/**
 * services/posterVisionService.js
 * Motor multimodal de Visión con IA para autocompletado de fichas de obras.
 *
 * Características:
 *  - Multimodalidad nativa con @google/genai y catálogo vigente Gemini 4 / Gemini 3.
 *  - Failover determinista: gemini-4-hydrogen → gemini-3.8-flash → gemini-3.6-flash.
 *  - Grounding con Google Search (tools: [{ googleSearch: {} }]) con fallback seguro si el tier no lo permite.
 *  - Protocolo estricto anti-alucinación: calibración de confianza (high/medium/low) y prohibición de inventar
 *    artistas, bandas, álbumes o años cuando la obra no contiene texto legible ni evidencia verificable.
 *  - Soporte de pista opcional del administrador (hint) y saneamiento seguro de nombre de archivo (fileName).
 *  - Soporte dual de imagen: base64 (dataUrl) o URL remota/local (Anti-SSRF y Anti-Path Traversal).
 *  - Inyección de categorías y franquicias reales desde PostgreSQL (Prisma).
 *  - Sanitización estricta anti-MDF, anti-materiales, anti-precios y anti-clichés.
 *  - Salida limpia tipada con Zod (Cero tags, cero sizes emitidos).
 */

import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { getJarvisApiKey } from './jarvisService.js';
import { getAllCategories, getAllFranchises } from './catalogService.js';
import { PROJECT_ROOT } from '../config/paths.js';

export const VISION_CANDIDATE_MODELS = [
  { name: 'gemini-4-hydrogen', timeoutMs: 25000, useSearch: true, thinkingLevel: 'MEDIUM' },
  { name: 'gemini-3.8-flash', timeoutMs: 22000, useSearch: true, thinkingLevel: 'MEDIUM' },
  { name: 'gemini-3.6-flash', timeoutMs: 18000, useSearch: false, thinkingLevel: 'LOW' }
];

export const posterVisionRawSchema = z.object({
  title: z.string().min(1, 'El título es requerido'),
  subtitle: z.string().optional().default(''),
  description: z.string().min(20, 'La descripción debe tener al menos 20 caracteres'),
  category: z.string(),
  franchiseId: z.string().optional().nullable(),
  confidence: z.enum(['high', 'medium', 'low']).optional().default('high'),
  uncertaintyNote: z.string().optional().nullable().default('')
});

/**
 * Extrae una pista textual útil a partir del nombre de archivo solo si contiene
 * información descriptiva real; descarta hashes de CDN (Deezer/Spotify/Apple),
 * UUIDs, códigos de cámara (IMG_, DSC_, PXL_), capturas y nombres genéricos.
 * @param {string} fileName
 * @returns {string}
 */
export function extractSafeFilenameHint(fileName) {
  if (!fileName || typeof fileName !== 'string') return '';

  const baseName = fileName
    .trim()
    .replace(/^.*[\\/]/, '')
    .replace(/\.[a-z0-9]{2,5}$/i, '');

  if (!baseName) return '';

  // Remover sufijos de copias locales tipo "(1)", "(2)"
  const withoutCopySuffix = baseName.replace(/\(\s*\d+\s*\)/g, ' ').trim();
  if (!withoutCopySuffix) return '';

  // Rechazar UUIDs explícitos
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(withoutCopySuffix)) {
    return '';
  }

  // Rechazar hashes hexadecimales largos (ej. Spotify ab67616d0000b273..., SHA/MD5)
  const compact = withoutCopySuffix.replace(/[\s_-]+/g, '');
  if (compact.length >= 16 && /^[0-9a-f]+$/i.test(compact)) {
    return '';
  }

  // Rechazar patrones CDN tipo "0x1900-000000-80-0-0" o meras dimensiones/números
  if (/^0x[0-9a-f\s_-]+$/i.test(withoutCopySuffix)) {
    return '';
  }
  if (/^[\d\sxX×._-]+$/.test(withoutCopySuffix)) {
    return '';
  }

  // Rechazar nombres automáticos de cámara, WhatsApp, capturas o descargas genéricas (con fechas/números, sin descartar nombres descriptivos como "poster-alvaro-diaz")
  if (/^(img|dsc|pxl|mvimg|vid|whatsapp[\s_-]*image|screenshot|captura([\s_-]*de[\s_-]*pantalla)?|screen[\s_-]*shot|photo|foto|image|imagen|picture|download|descarga|untitled|sin[\s_-]*t[ií]tulo|poster|p[oó]ster|obra|archivo|file|media|cover|portada)([\s._-]*(at|a\.?m\.?|p\.?m\.?|wa\d+|\d+))*$/i.test(withoutCopySuffix)) {
    return '';
  }

  // Normalizar separadores y limpiar caracteres de control / delimitadores XML
  const cleaned = withoutCopySuffix
    .replace(/[_-]+/g, ' ')
    .replace(/[<>`"{}[\]]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Debe conservar al menos 3 letras reales y no ser mayoritariamente códigos numéricos
  const letterCount = (cleaned.match(/[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]/g) || []).length;
  if (letterCount < 3) return '';

  return cleaned.slice(0, 140);
}

/**
 * Sanitiza la pista explícita proporcionada por el administrador.
 * @param {string} rawHint
 * @returns {string}
 */
export function sanitizeAdminHint(rawHint) {
  if (!rawHint || typeof rawHint !== 'string') return '';
  return rawHint
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 200);
}

/**
 * Extrae y parsea JSON de la respuesta del modelo, tolerando bloques ```json ... ```
 * que ocasionalmente rodean la salida cuando se combina con herramientas de búsqueda.
 * @param {string} rawText
 * @returns {object}
 */
export function parseVisionJsonPayload(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('La respuesta del modelo de visión llegó vacía.');
  }

  const trimmed = rawText.trim();
  const candidates = [trimmed];

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    candidates.push(fenceMatch[1].trim());
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  let lastErr;
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw new Error(`La respuesta de visión IA no es un JSON válido: ${lastErr?.message || 'formato inesperado'}`);
}

/**
 * Purgador determinista de menciones a materiales de fábrica y precios.
 * @param {string} text
 * @returns {string}
 */
export function stripProhibitedTerms(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/\b(madera\s+)?mdf(\s+de)?\s*(5\.5\s*mm)?/gi, '')
    .replace(/\b5\.5\s*mm\b/gi, '')
    .replace(/\bhp\s*l[aá]tex\b/gi, '')
    .replace(/\bcintas?\s+tesa\b/gi, '')
    .replace(/\btesa\b/gi, '')
    .replace(/\bvinil\b/gi, '')
    .replace(/\bpvc\b/gi, '')
    .replace(/\bquetzales?\b/gi, '')
    .replace(/\bq\s*\d+(\.\d+)?\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();
}

/**
 * Purgador de arranques cliché acartonados.
 * @param {string} text
 * @returns {string}
 */
export function stripCliches(text) {
  if (!text || typeof text !== 'string') return '';
  const CLICHE_REGEX = /^((espectacular|hermosa?|incre[ií]ble|maravillos[oa]|impresionante|fascinante)\s+(p[oó]ster|composici[oó]n|cuadro|l[aá]mina|dise[ñn]o|obra)\s+(de\s+|que\s+)?)/i;
  let clean = text.trim();
  while (CLICHE_REGEX.test(clean)) {
    clean = clean.replace(CLICHE_REGEX, '').trim();
    if (clean.length > 0) {
      clean = clean.charAt(0).toUpperCase() + clean.slice(1);
    }
  }
  return clean;
}

/**
 * Sanitiza y homologa el análisis de visión contra la base de datos real.
 * @param {object} rawAnalysis
 * @param {Array} validCategories
 * @param {Array} validFranchises
 * @returns {{ title: string, subtitle: string, description: string, category: string, franchiseId: string, confidence: 'high'|'medium'|'low', uncertaintyNote: string, groundedWithSearch: boolean, modelUsed: string|null }}
 */
export function sanitizeVisionAnalysis(rawAnalysis, validCategories = [], validFranchises = []) {
  if (!rawAnalysis || typeof rawAnalysis !== 'object') {
    throw new Error('El análisis de visión debe ser un objeto válido.');
  }

  // 1. Sanitizar textos
  const title = stripProhibitedTerms(rawAnalysis.title || '');
  const subtitle = stripProhibitedTerms(rawAnalysis.subtitle || '');
  let description = stripProhibitedTerms(rawAnalysis.description || '');
  description = stripCliches(description);

  // 2. Mapear categoría contra PostgreSQL
  const activeCats = validCategories.filter(c => {
    const id = typeof c === 'string' ? c : c.id;
    return id && id !== 'TODOS';
  });

  const rawCat = String(rawAnalysis.category || '').toUpperCase().trim();
  let matchedCategory = '';

  // Coincidencia exacta por ID
  const directCat = activeCats.find(c => {
    const id = typeof c === 'string' ? c : c.id;
    return id.toUpperCase() === rawCat;
  });

  if (directCat) {
    matchedCategory = typeof directCat === 'string' ? directCat : directCat.id;
  } else {
    // Coincidencia por nombre normalizado
    const nameMatch = activeCats.find(c => {
      const name = typeof c === 'object' && c.name ? c.name.toUpperCase() : '';
      return name && (name === rawCat || rawCat.includes(name) || name.includes(rawCat));
    });
    if (nameMatch) {
      matchedCategory = typeof nameMatch === 'string' ? nameMatch : nameMatch.id;
    } else {
      matchedCategory = activeCats[0] ? (typeof activeCats[0] === 'string' ? activeCats[0] : activeCats[0].id) : 'GENERAL';
    }
  }

  // 3. Mapear franquicia contra PostgreSQL
  const rawFranchise = String(rawAnalysis.franchiseId || '').toLowerCase().trim();
  let matchedFranchiseId = '';

  if (rawFranchise && !['ninguna', 'none', 'null', 'independiente', 'n/a', 'undefined'].includes(rawFranchise)) {
    const foundFranchise = validFranchises.find(f => {
      const fId = String(f.id || '').toLowerCase();
      const fSlug = String(f.slug || '').toLowerCase();
      const fName = String(f.name || '').toLowerCase();
      return fId === rawFranchise || fSlug === rawFranchise || fName === rawFranchise;
    });
    if (foundFranchise) {
      matchedFranchiseId = foundFranchise.slug || foundFranchise.id;
    }
  }

  // 4. Normalizar confianza y nota de incertidumbre
  const rawConfidence = String(rawAnalysis.confidence || 'high').toLowerCase().trim();
  const confidence = ['high', 'medium', 'low'].includes(rawConfidence) ? rawConfidence : 'high';
  const uncertaintyNote = stripProhibitedTerms(rawAnalysis.uncertaintyNote || '').slice(0, 320);

  // 5. Salida limpia: estrictamente CERO tags, CERO sizes
  return {
    title,
    subtitle,
    description,
    category: matchedCategory,
    franchiseId: matchedFranchiseId,
    confidence,
    uncertaintyNote,
    groundedWithSearch: Boolean(rawAnalysis.groundedWithSearch),
    modelUsed: rawAnalysis.modelUsed || null
  };
}

/**
 * Convierte un dataUrl o una URL en un payload base64 inlineData para Gemini.
 * @param {{ dataUrl?: string, imageUrl?: string }} source
 * @returns {Promise<{ mimeType: string, base64Data: string }>}
 */
const ALLOWED_REMOTE_IMAGE_HOSTS = new Set([
  'storage.googleapis.com'
]);

const ALLOWED_LOCAL_IMAGE_EXTENSIONS = new Set([
  '.webp',
  '.png',
  '.jpg',
  '.jpeg'
]);

export async function resolveImageInlineData({ dataUrl, imageUrl }) {
  if (dataUrl && typeof dataUrl === 'string' && dataUrl.startsWith('data:')) {
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
    if (!match) throw new Error('El formato dataUrl de la imagen no es un base64 válido.');
    return {
      mimeType: match[1] || 'image/jpeg',
      base64Data: match[2]
    };
  }

  if (imageUrl && typeof imageUrl === 'string') {
    const trimmedUrl = imageUrl.trim();

    if (trimmedUrl.includes('\0') || /%00/i.test(trimmedUrl)) {
      throw new Error('Ruta local no permitida: contiene caracteres inválidos.');
    }

    // 1. URL remota: Permitir exclusivamente HTTPS desde Google Cloud Storage oficial (Anti-SSRF)
    if (trimmedUrl.startsWith('http://') || trimmedUrl.startsWith('https://')) {
      let parsedUrl;
      try {
        parsedUrl = new URL(trimmedUrl);
      } catch {
        throw new Error('SSRF bloqueado: URL remota malformada.');
      }

      if (parsedUrl.protocol !== 'https:' || !ALLOWED_REMOTE_IMAGE_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
        throw new Error('SSRF bloqueado: Solo se permiten URLs HTTPS del bucket oficial storage.googleapis.com.');
      }

      const response = await fetch(parsedUrl.toString(), {
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) {
        throw new Error(`No se pudo descargar la imagen desde ${trimmedUrl} (HTTP ${response.status})`);
      }
      const arrayBuffer = await response.arrayBuffer();
      const mimeType = response.headers.get('content-type') || 'image/jpeg';
      return {
        mimeType,
        base64Data: Buffer.from(arrayBuffer).toString('base64')
      };
    }

    // 2. Ruta local: Confinada estrictamente dentro de public/posters/uploads (Anti-Path Traversal)
    let decodedPath = trimmedUrl;
    try {
      decodedPath = decodeURIComponent(trimmedUrl);
    } catch {
      throw new Error('Ruta local no permitida: codificación URL inválida.');
    }

    if (decodedPath.includes('..') || decodedPath.includes('\\')) {
      throw new Error('Ruta local no permitida: intento de Path Traversal detectado.');
    }

    const cleanRelPath = decodedPath.replace(/^\/+/, '');
    const allowedUploadsRoot = path.resolve(PROJECT_ROOT, 'public', 'posters', 'uploads');
    const candidatePath = path.resolve(PROJECT_ROOT, 'public', cleanRelPath);

    if (!candidatePath.startsWith(allowedUploadsRoot + path.sep)) {
      throw new Error('Ruta local no permitida: el archivo debe residir dentro de /posters/uploads/.');
    }

    const ext = path.extname(candidatePath).toLowerCase();
    if (!ALLOWED_LOCAL_IMAGE_EXTENSIONS.has(ext)) {
      throw new Error('Ruta local no permitida: extensión de imagen no permitida.');
    }

    if (fs.existsSync(candidatePath)) {
      const fileBuffer = await fs.promises.readFile(candidatePath);
      const mimeType = ext === '.webp' ? 'image/webp' : (ext === '.png' ? 'image/png' : 'image/jpeg');
      return {
        mimeType,
        base64Data: fileBuffer.toString('base64')
      };
    }

    throw new Error(`No se encontró el archivo local de imagen en: ${imageUrl}`);
  }

  throw new Error('Debes proporcionar un "dataUrl" en base64 o una "imageUrl" válida.');
}

/**
 * Construye el prompt multimodal calibrado con fecha vigente, contexto opcional y
 * protocolo estricto anti-alucinación.
 * @param {{ categoriesPromptList: string, franchisesPromptList: string, adminHint?: string, filenameHint?: string, now?: Date }} params
 * @returns {string}
 */
export function buildPosterVisionPrompt({
  categoriesPromptList,
  franchisesPromptList,
  adminHint = '',
  filenameHint = '',
  now = new Date()
}) {
  const currentYear = now.getUTCFullYear();
  const currentMonthYear = now.toLocaleDateString('es-GT', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  });

  const contextBlocks = [];
  if (adminHint) {
    contextBlocks.push(
      `PISTA EXPLÍCITA DEL ADMINISTRADOR (Contexto prioritario proporcionado por el equipo de Deco Vintage): "${adminHint}"\n` +
      `→ Usa Google Search para verificar los datos reales y actualizados de esta obra (artista, álbum, película, fecha real de lanzamiento y detalles visuales) y combínalos con lo que observas directamente en la imagen. Si la imagen contradice totalmente la pista, prioriza la evidencia visual y menciónalo en uncertaintyNote.`
    );
  }
  if (filenameHint) {
    contextBlocks.push(
      `NOMBRE DEL ARCHIVO SUBIDO (Pista secundaria débil): "${filenameHint}"\n` +
      `→ Verifícalo visualmente contra la imagen y con Google Search antes de usarlo; descártalo si no coincide con la imagen.`
    );
  }

  const contextSection = contextBlocks.length > 0
    ? `\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nCONTEXTO ADICIONAL DISPONIBLE:\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n${contextBlocks.join('\n\n')}\n`
    : '';

  return `
Eres el Curador Experto en Arte Pop, Cine, Música, Automovilismo, Videojuegos y Cuadros de Colección de Deco Vintage Guate.
Fecha actual de referencia: ${currentMonthYear} (estamos en ${currentYear}).
Tu tarea es analizar visualmente la imagen proporcionada de un póster decorativo y autocompletar con máxima precisión factual la ficha técnica de la obra.
${contextSection}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
PROTOCOLO ESTRICTO ANTI-ALUCINACIÓN Y VERIFICACIÓN FACTUAL (PRIORIDAD #1):
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
1. VERIFICACIÓN WEB EN TIEMPO REAL: Tienes acceso a Google Search. Cuando detectes una portada de álbum, artista, película, serie, videojuego, deportista o diseño reciente (incluyendo lanzamientos de ${currentYear - 1} y ${currentYear}), usa Google Search para confirmar el título exacto, artista/autor, año y detalles reales antes de redactar la ficha.
2. PROHIBICIÓN ABSOLUTA DE ADIVINAR O INVENTAR:
   - Si la imagen NO tiene texto legible y NO puedes confirmar con certeza verificable de qué artista, banda, álbum, película o personaje se trata (ni por reconocimiento inequívoco ni mediante confirmación real en Google Search), ESTÁ TERMINANTEMENTE PROHIBIDO adivinar o asignar otra banda, álbum o película solo por parecido superficial (por ejemplo, confundir un símbolo o textura con otro grupo).
   - Ante duda real o portada abstracta/minimalista no identificable:
     * Asigna "confidence": "low".
     * En "uncertaintyNote", explica en 1 oración clara en español que la imagen no contiene texto ni pistas suficientes para confirmar la obra exacta e invita a escribir el nombre del artista/álbum/película en el campo de pista y pulsar "Regenerar con IA".
     * En "title" y "subtitle", redacta un título y subtítulo sobrios basados ÚNICAMENTE en lo que se ve visualmente (sin inventar artistas, bandas, discos ni años).
     * En "description", describe solo los elementos visuales reales, la paleta de colores, la composición y los espacios donde luce bien (sin inventar contexto histórico ni fechas falsas).
3. CALIBRACIÓN DE CONFIANZA ("confidence"):
   - "high": Obra identificada con certeza verificable (texto legible en la imagen, figura/escena inequívoca, pista del administrador confirmada o coincidencia verificada vía Google Search). Deja "uncertaintyNote": "".
   - "medium": Identificas con seguridad al artista, franquicia o tema principal, pero el subtítulo o edición exacta es descriptivo/interpretativo. Deja "uncertaintyNote" breve si aplica o "".
   - "low": No es posible confirmar con certeza qué obra/artista/álbum exacto representa la imagen sin una pista humana.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
EJEMPLOS DE REFERENCIA DEL CATÁLOGO REAL DE DECO VINTAGE (TONO Y LONGITUD EXACTA):
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Ejemplo 1 (Deportes):
{
  "title": "Lionel Messi",
  "subtitle": "La Sonrisa del Campeón del Mundo",
  "description": "Emotivo retrato de Lionel Messi luciendo la histórica camiseta albiceleste de las tres estrellas con el parche dorado de Campeón del Mundo de la FIFA. La fotografía captura la sonrisa serena y plena del astro argentino tras alcanzar la gloria eterna en Qatar, iluminada con un cálido contraste que resalta cada detalle del uniforme. Una pieza cargada de inspiración y orgullo futbolero, ideal para destacar en salas de televisión, estudios, oficinas o rincones deportivos.",
  "category": "FUTBOL",
  "franchiseId": "",
  "confidence": "high",
  "uncertaintyNote": ""
}

Ejemplo 2 (Música / Portada de Álbum):
{
  "title": "Sabrina Carpenter",
  "subtitle": "Espresso Vintage Cinema Poster",
  "description": "Diseño de inspiración retro estilo cartelera de cine clásico años 50 dedicado al éxito mundial 'Espresso' de Sabrina Carpenter. La composición presenta a la artista en una pose veraniega junto al mar con tipografía vintage en tonos turquesa, crema y bronceado costero que evocan el glamour clásico de Hollywood. Perfecto para dar un toque fresco, pop y sofisticado a dormitorios, vestidores, estudios creativos o rincones musicales.",
  "category": "MUSICA",
  "franchiseId": "portadas-de-discos",
  "confidence": "high",
  "uncertaintyNote": ""
}

Ejemplo 3 (Cine):
{
  "title": "Rocky Balboa",
  "subtitle": "Victoria Épica en Rocky IV",
  "description": "Icónica escena de triunfo de Sylvester Stallone como Rocky Balboa alzando el brazo en el cuadrilátero envuelto en las barras y estrellas tras su legendario combate en Rocky IV. La intensa iluminación dramática del ring resalta la determinación, el esfuerzo y la resiliencia del campeón más querido del cine. Una lámina de pura motivación y carácter, perfecta para gimnasios en casa, zonas de entrenamiento, oficinas o salas de entretenimiento.",
  "category": "SERIESYPELICULAS",
  "franchiseId": "",
  "confidence": "high",
  "uncertaintyNote": ""
}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
ESTRUCTURA DE CAMPOS A COMPLETAR:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
1. title: Nombre limpio y directo del protagonista, artista, vehículo, película o tema (ej: "Álvaro Díaz", "Olivia Rodrigo", "Porsche 911 GT3 RS", "Spider-Man"). Si confidence es "low", título puramente descriptivo de lo que se ve.
2. subtitle: El rasgo diferenciador específico: nombre exacto del álbum, escena icónica, año verificado, edición o estilo visual (ej: "OMAKASE", "Edición Técnica Blueprint", "Enfrentamiento en Namekusei").
3. category: DEBE ser uno de los IDs exactos de la lista de CATEGORÍAS DISPONIBLES.
4. franchiseId: Si la obra pertenece a una de las FRANQUICIAS DISPONIBLES (por ejemplo, "portadas-de-discos" para portadas cuadradas de álbumes musicales), usa su ID exacto. Si no pertenece a ninguna de la lista, asigna "" (cadena vacía).
5. description: Un único párrafo orgánico y fluido de 3 oraciones (~45 a 75 palabras):
   - Oración 1: Contexto histórico, cultural, cinematográfico, musical o automovilístico REAL Y VERIFICADO de la obra (o descripción directa de la pieza si confidence es "low").
   - Oración 2: Lectura visual y artística fiel a lo que realmente aparece en la imagen (paleta de colores, pose, iluminación, símbolos, tipografía o estilo gráfico).
   - Oración 3: Atmósfera que transmite y recomendación natural de espacios donde luce ideal.
6. confidence: "high", "medium" o "low".
7. uncertaintyNote: Cadena vacía "" si confidence es "high"; aviso breve y útil en español si falta información para identificar la obra.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
CANDADOS COERCITIVOS (PROHIBICIONES ESTRICTAS):
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
- PROHIBIDO mencionar materiales de fabricación o acabados físicos (MDF, 5.5mm, HP Látex, vinil, cinta Tesa, PVC, madera, etc.).
- PROHIBIDO mencionar precios o monedas (Q25, Quetzales, etc.).
- PROHIBIDO comenzar la descripción con clichés como "Espectacular póster...", "Hermosa composición...", "Increíble cuadro...", "Maravilloso diseño..." o "Impresionante lámina...". Inicia directo con el protagonista, la escena o la historia.
- PROHIBIDO emitir campos de medidas, tamaños o palabras clave (tags).

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
LISTA DE CATEGORÍAS DISPONIBLES (Usa el ID exacto):
  ${categoriesPromptList}

LISTA DE FRANQUICIAS DISPONIBLES (Usa el ID exacto o "" si no aplica):
  ${franchisesPromptList}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Devuelve ÚNICAMENTE un objeto JSON válido con esta estructura exacta:
{
  "title": "string",
  "subtitle": "string",
  "description": "string",
  "category": "ID_CATEGORIA",
  "franchiseId": "ID_FRANQUICIA_O_VACIO",
  "confidence": "high",
  "uncertaintyNote": ""
}
`.trim();
}

async function invokeVisionCandidate(ai, candidate, { mimeType, base64Data, promptText, useSearch }) {
  const config = {
    responseMimeType: 'application/json',
    ...(candidate.thinkingLevel ? { thinkingConfig: { thinkingLevel: candidate.thinkingLevel } } : {}),
    ...(useSearch ? { tools: [{ googleSearch: {} }] } : {})
  };

  const apiCallPromise = ai.models.generateContent({
    model: candidate.name,
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Data
            }
          },
          {
            text: promptText
          }
        ]
      }
    ],
    config
  });

  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error(`Timeout tras ${candidate.timeoutMs}ms con el modelo ${candidate.name}`)),
      candidate.timeoutMs
    );
  });

  try {
    return await Promise.race([apiCallPromise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Ejecuta el análisis multimodal de la imagen con Gemini (con Grounding vía Google Search y
 * protocolo anti-alucinación).
 * @param {{ dataUrl?: string, imageUrl?: string, hint?: string, fileName?: string }} imageSource
 * @param {{ categories?: Array, franchises?: Array }} [options]
 * @returns {Promise<{ title: string, subtitle: string, description: string, category: string, franchiseId: string, confidence: 'high'|'medium'|'low', uncertaintyNote: string, groundedWithSearch: boolean, modelUsed: string }>}
 */
export async function analyzePosterImageWithVision(imageSource, options = {}) {
  const apiKey = getJarvisApiKey();
  if (!apiKey) {
    throw new Error('No se ha configurado la API Key de Gemini (GEMINI_API_KEY o VITE_GEMINI_API_KEY).');
  }

  const { mimeType, base64Data } = await resolveImageInlineData(imageSource);
  const adminHint = sanitizeAdminHint(imageSource?.hint || options.hint || '');
  const filenameHint = extractSafeFilenameHint(imageSource?.fileName || options.fileName || '');

  // Obtener categorías y franquicias vivas de PostgreSQL si no fueron inyectadas
  const rawCategories = Array.isArray(options.categories) && options.categories.length > 0
    ? options.categories
    : await getAllCategories();

  const activeCategories = rawCategories.filter(c => (typeof c === 'string' ? c : c.id) !== 'TODOS');

  const rawFranchises = Array.isArray(options.franchises) && options.franchises.length > 0
    ? options.franchises
    : await getAllFranchises();

  const categoriesPromptList = activeCategories
    .map(c => `ID: "${c.id}" — Nombre: "${c.name || c.id}"`)
    .join('\n  ');

  const franchisesPromptList = rawFranchises
    .map(f => `ID: "${f.slug || f.id}" — Colección: "${f.name}"`)
    .join('\n  ');

  const promptText = buildPosterVisionPrompt({
    categoriesPromptList,
    franchisesPromptList,
    adminHint,
    filenameHint
  });

  let lastError = null;
  const ai = new GoogleGenAI({ apiKey });

  for (const candidate of VISION_CANDIDATE_MODELS) {
    // Si el candidato soporta búsqueda web, intentamos primero con Grounding y, si el tier/API rechaza la herramienta,
    // hacemos fallback inmediato en el mismo modelo sin búsqueda antes de bajar de categoría de modelo.
    const searchAttempts = candidate.useSearch ? [true, false] : [false];

    for (const useSearch of searchAttempts) {
      try {
        const response = await invokeVisionCandidate(ai, candidate, {
          mimeType,
          base64Data,
          promptText,
          useSearch
        });

        const rawText = response.text || '';
        const parsedJson = parseVisionJsonPayload(rawText);

        // Validación Fail-Fast Zod
        const validated = posterVisionRawSchema.parse(parsedJson);

        const groundingMeta = response.candidates?.[0]?.groundingMetadata;
        const groundedWithSearch = Boolean(
          useSearch && (
            (Array.isArray(groundingMeta?.webSearchQueries) && groundingMeta.webSearchQueries.length > 0) ||
            (Array.isArray(groundingMeta?.groundingChunks) && groundingMeta.groundingChunks.length > 0)
          )
        );

        // Sanitización determinista anti-clichés y anti-materiales
        const sanitized = sanitizeVisionAnalysis(
          {
            ...validated,
            groundedWithSearch,
            modelUsed: candidate.name
          },
          activeCategories,
          rawFranchises
        );

        return sanitized;
      } catch (err) {
        const isTimeout = /Timeout tras/i.test(err?.message || '');
        console.warn(
          `[PosterVisionService] Falló modelo ${candidate.name} (search=${useSearch}): ${err.message}.`
        );
        lastError = err;
        // Si dio timeout en modo con búsqueda, sí conviene probar el mismo modelo sin búsqueda (mucho más rápido);
        // si falló sin búsqueda, pasamos al siguiente candidato.
        if (!useSearch && isTimeout) break;
      }
    }
  }

  throw new Error(`El análisis de visión con IA no pudo completarse tras consultar los modelos candidatos: ${lastError?.message || 'Error desconocido'}`);
}

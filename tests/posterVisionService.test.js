import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  stripProhibitedTerms,
  stripCliches,
  sanitizeVisionAnalysis,
  posterVisionRawSchema,
  VISION_CANDIDATE_MODELS,
  resolveImageInlineData,
  extractSafeFilenameHint,
  sanitizeAdminHint,
  parseVisionJsonPayload,
  buildPosterVisionPrompt
} from '../services/posterVisionService.js';

describe('🔬 Suite de Pruebas: Motor de Visión IA de Pósters (posterVisionService)', () => {
  const sampleCategories = [
    { id: 'SUPERHEROES', name: 'SUPERHÉROES' },
    { id: 'ANIME', name: 'ANIME & MANGA' },
    { id: 'FUTBOL', name: 'FÚTBOL' },
    { id: 'MUSICA', name: 'MÚSICA & BANDAS' },
    { id: 'AUTOS', name: 'AUTOS & VELOCIDAD' }
  ];

  const sampleFranchises = [
    { id: 'marvel', slug: 'marvel', name: 'Marvel Universe' },
    { id: 'portadas-de-discos', slug: 'portadas-de-discos', name: 'Portadas de Discos' },
    { id: 'formula-1', slug: 'formula-1', name: 'Fórmula 1' }
  ];

  it('1. Modelos candidatos deben priorizar Gemini 4 Hydrogen con Grounding y failover de la serie Gemini 3/4 aprobada', () => {
    assert.ok(VISION_CANDIDATE_MODELS.length >= 2, 'Debe haber al menos 2 modelos para failover');
    assert.equal(VISION_CANDIDATE_MODELS[0].name, 'gemini-4-hydrogen', 'El modelo primario debe ser gemini-4-hydrogen');
    assert.equal(VISION_CANDIDATE_MODELS[0].useSearch, true, 'El modelo primario debe activar Grounding con Google Search');
    const validNames = ['gemini-4-hydrogen', 'gemini-4-argon', 'gemini-4-neon', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
    for (const cand of VISION_CANDIDATE_MODELS) {
      assert.ok(validNames.includes(cand.name), `El modelo ${cand.name} debe pertenecer a la serie Gemini 3/4 vigente`);
      assert.ok(cand.timeoutMs >= 15000, `El timeout de ${cand.name} debe dar margen realista para razonamiento/búsqueda`);
    }
  });

  it('2. stripProhibitedTerms debe erradicar menciones a MDF, 5.5mm, HP Látex, Cinta Tesa, Vinil y Precios', () => {
    const dirtyText = 'Cuadro impreso en madera MDF 5.5mm con tintas HP Látex y cinta Tesa incluida por Q25 Quetzales.';
    const clean = stripProhibitedTerms(dirtyText);

    assert.ok(!clean.toLowerCase().includes('mdf'), 'No debe contener MDF');
    assert.ok(!clean.toLowerCase().includes('5.5mm'), 'No debe contener 5.5mm');
    assert.ok(!clean.toLowerCase().includes('látex') && !clean.toLowerCase().includes('latex'), 'No debe contener látex');
    assert.ok(!clean.toLowerCase().includes('tesa'), 'No debe contener tesa');
    assert.ok(!clean.toLowerCase().includes('quetzales'), 'No debe contener quetzales');
    assert.ok(!clean.includes('Q25'), 'No debe contener Q25');
  });

  it('3. stripCliches debe eliminar arranques acartonados ("Espectacular póster...", "Hermosa composición...")', () => {
    const cliche1 = 'Espectacular póster de Ayrton Senna celebrando en Mónaco con su clásico casco amarillo.';
    assert.equal(stripCliches(cliche1), 'Ayrton Senna celebrando en Mónaco con su clásico casco amarillo.');

    const cliche2 = 'Hermosa composición que retrata a Darth Vader con su sable carmesí en el pasillo de la nave.';
    assert.equal(stripCliches(cliche2), 'Retrata a Darth Vader con su sable carmesí en el pasillo de la nave.');

    const cliche3 = 'Increíble cuadro del Batimóvil rodando por Ciudad Gótica bajo la lluvia.';
    assert.equal(stripCliches(cliche3), 'Del Batimóvil rodando por Ciudad Gótica bajo la lluvia.');
  });

  it('4. sanitizeVisionAnalysis debe homologar categoría, franquicia y metadatos de confianza manteniendo CERO tags/sizes', () => {
    const raw = {
      title: 'Spider-Man',
      subtitle: 'Balanceo en Nueva York',
      description: 'Espectacular cuadro de Spider-Man surcando los rascacielos al atardecer sobre MDF 5.5mm con cinta Tesa. Ideal para habitaciones juveniles.',
      category: 'SUPERHEROES',
      franchiseId: 'marvel',
      confidence: 'high',
      uncertaintyNote: '',
      groundedWithSearch: true,
      modelUsed: 'gemini-4-hydrogen',
      tags: ['spiderman', 'marvel', 'comic'], // Inyección que debe ser eliminada
      sizes: ['MINI', 'PEQUENO']             // Inyección que debe ser eliminada
    };

    const sanitized = sanitizeVisionAnalysis(raw, sampleCategories, sampleFranchises);

    assert.equal(sanitized.title, 'Spider-Man');
    assert.equal(sanitized.subtitle, 'Balanceo en Nueva York');
    assert.equal(sanitized.category, 'SUPERHEROES');
    assert.equal(sanitized.franchiseId, 'marvel');
    assert.equal(sanitized.confidence, 'high');
    assert.equal(sanitized.uncertaintyNote, '');
    assert.equal(sanitized.groundedWithSearch, true);
    assert.equal(sanitized.modelUsed, 'gemini-4-hydrogen');
    assert.ok(!sanitized.description.includes('Espectacular cuadro de'));
    assert.ok(!sanitized.description.includes('MDF'));
    assert.ok(!sanitized.description.includes('Tesa'));

    // CANDADOS INQUEBRANTABLES: Cero tags y Cero sizes
    assert.equal(sanitized.tags, undefined, 'tags NUNCA debe emitirse');
    assert.equal(sanitized.sizes, undefined, 'sizes NUNCA debe emitirse');
    assert.equal(sanitized.selectedSizeIds, undefined, 'selectedSizeIds NUNCA debe emitirse');
  });

  it('5. sanitizeVisionAnalysis debe preservar confidence="low" y uncertaintyNote limpia cuando falta contexto', () => {
    const raw = {
      title: 'Textura Orgánica Rosada con Símbolo Negro',
      subtitle: 'Arte Minimalista Cuadrado',
      description: 'Composición cuadrada con textura orgánica rosada y un emblema geométrico negro centrado. Su estética audaz y moderna aporta carácter a estudios creativos.',
      category: 'MUSICA',
      franchiseId: 'franquicia-inventada-desconocida',
      confidence: 'low',
      uncertaintyNote: 'La imagen no contiene texto legible; escribe el artista o álbum en la pista y regenera sobre MDF 5.5mm.'
    };

    const sanitized = sanitizeVisionAnalysis(raw, sampleCategories, sampleFranchises);
    assert.equal(sanitized.franchiseId, '', 'Franquicia no listada en PostgreSQL debe retornar cadena vacía');
    assert.equal(sanitized.confidence, 'low');
    assert.ok(sanitized.uncertaintyNote.includes('artista o álbum'));
    assert.ok(!sanitized.uncertaintyNote.toLowerCase().includes('mdf'), 'uncertaintyNote también debe purgar términos prohibidos');
  });

  it('6. posterVisionRawSchema debe rechazar descripciones insuficientes o campos vacíos', () => {
    assert.throws(() => {
      posterVisionRawSchema.parse({
        title: '',
        subtitle: 'Sub',
        description: 'Corta',
        category: 'FUTBOL'
      });
    });

    const lowConfParsed = posterVisionRawSchema.parse({
      title: 'Portada Minimalista',
      subtitle: '',
      description: 'Composición gráfica moderna con paleta rosada y contraste geométrico central ideal para estudios.',
      category: 'MUSICA',
      confidence: 'low',
      uncertaintyNote: 'Sin texto legible para identificar la obra.'
    });
    assert.equal(lowConfParsed.confidence, 'low');
  });

  it('7. resolveImageInlineData procesa dataUrl base64 válido y bloquea rutas fuera de /posters/uploads/', async () => {
    const valid = await resolveImageInlineData({ dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=' });
    assert.equal(valid.mimeType, 'image/webp');
    assert.ok(valid.base64Data.length > 10);

    await assert.rejects(
      async () => resolveImageInlineData({ imageUrl: 'server.js' }),
      /Ruta local no permitida/i
    );
  });

  it('8. extractSafeFilenameHint descarta hashes CDN (0x1900, Spotify, UUID, IMG_*) y conserva nombres descriptivos', () => {
    assert.equal(extractSafeFilenameHint('0x1900-000000-80-0-0 (1).jpg'), '');
    assert.equal(extractSafeFilenameHint('ab67616d0000b273a1b2c3d4e5f60718.jpg'), '');
    assert.equal(extractSafeFilenameHint('550e8400-e29b-41d4-a716-446655440000.webp'), '');
    assert.equal(extractSafeFilenameHint('IMG_20260522_143012.jpg'), '');
    assert.equal(extractSafeFilenameHint('WhatsApp Image 2026-05-22 at 10.15.22.jpeg'), '');
    assert.equal(extractSafeFilenameHint('Screenshot 2026-12-08.png'), '');
    assert.equal(extractSafeFilenameHint('download (2).webp'), '');
    assert.equal(extractSafeFilenameHint('Alvaro_Diaz_-_Omakase_(2026).jpg'), 'Alvaro Diaz Omakase');
    assert.equal(extractSafeFilenameHint('Olivia-Rodrigo-you-seem-pretty-sad.webp'), 'Olivia Rodrigo you seem pretty sad');
  });

  it('9. parseVisionJsonPayload y buildPosterVisionPrompt soportan JSON con fences Markdown, pista admin y protocolo anti-alucinación', () => {
    const fenced = '```json\n{"title":"Álvaro Díaz","subtitle":"OMAKASE","description":"Portada oficial del álbum OMAKASE de Álvaro Díaz.","category":"MUSICA","franchiseId":"portadas-de-discos","confidence":"high","uncertaintyNote":""}\n```';
    const parsed = parseVisionJsonPayload(fenced);
    assert.equal(parsed.title, 'Álvaro Díaz');
    assert.equal(parsed.subtitle, 'OMAKASE');

    const cleanHint = sanitizeAdminHint('  Álvaro Díaz <script> Omakase \n 2026  ');
    assert.equal(cleanHint, 'Álvaro Díaz script Omakase 2026');

    const prompt = buildPosterVisionPrompt({
      categoriesPromptList: 'ID: "MUSICA" — Nombre: "MÚSICA & BANDAS"',
      franchisesPromptList: 'ID: "portadas-de-discos" — Colección: "Portadas de Discos"',
      adminHint: 'Álvaro Díaz Omakase',
      now: new Date('2026-12-08T12:00:00Z')
    });
    assert.ok(prompt.includes('2026'), 'El prompt debe inyectar el año vigente para verificar lanzamientos recientes');
    assert.ok(prompt.includes('PROHIBICIÓN ABSOLUTA DE ADIVINAR'), 'El prompt debe incluir protocolo anti-alucinación explícito');
    assert.ok(prompt.includes('Álvaro Díaz Omakase'), 'El prompt debe incluir la pista del administrador');
  });
});

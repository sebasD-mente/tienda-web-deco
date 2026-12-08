/**
 * routes/catalogRoutes.js
 * Catalog and image management endpoints — 100% Stateless & PostgreSQL-backed.
 * Zero Split-Brain: No JSON files used.
 */

import { Router } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { requireAuth, verifyAuthToken } from '../middleware/auth.js';
import {
  getAllPosters,
  getPosterById,
  upsertPosterFromAdmin,
  updatePosterStatus,
  deletePoster,
  getFullCatalog,
  getCachedFullCatalog,
  getAllFranchises,
  upsertFranchise,
  deleteFranchise,
  getAllCategories,
  upsertCategory,
  deleteCategory,
  getStoreSettings,
  updateStoreSettings,
} from '../services/catalogService.js';
import { processImageBuffer, dataUrlToBuffer } from '../services/imageService.js';
import { deleteFromGCS } from '../services/gcsService.js';
import { PROJECT_ROOT, UPLOADS_DIR } from '../config/paths.js';
import { validate } from '../middleware/validate.js';
import {
  posterCreateSchema,
  posterUpdateSchema,
  posterPatchSchema,
  categoryCreateSchema,
  franchiseCreateSchema,
} from '../validators/adminSchemas.js';
import { analyzePosterImageWithVision } from '../services/posterVisionService.js';

const router = Router();

function isRequestAuthorizedAdmin(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.replace(/^Bearer\s+/, '').trim();
  return Boolean(token && verifyAuthToken(token));
}

// ── Multer In-Memory Storage (Stateless Gateway) ─────────────────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB max file limit
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Solo se permiten archivos de imagen válidos (PNG, JPG, WebP, etc.).'), false);
    }
  }
});

// ── GET /api/catalog (Public — Central Source of Truth from PostgreSQL) ──────
router.get('/catalog', async (req, res, next) => {
  try {
    const wantsUnpublished = req.query.includeUnpublished === 'true';

    if (wantsUnpublished && !isRequestAuthorizedAdmin(req)) {
      if (typeof res.setHeader === 'function') res.setHeader('Cache-Control', 'no-store, private');
      return res.status(401).json({
        success: false,
        error: 'Acceso no autorizado. Se requiere sesión de administrador para consultar obras no publicadas.'
      });
    }

    if (typeof res.setHeader === 'function') {
      if (wantsUnpublished) {
        res.setHeader('Cache-Control', 'no-store, private');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
      }
    }

    const catalog = wantsUnpublished
      ? await getFullCatalog({ includeUnpublished: true })
      : await getCachedFullCatalog();
    return res.status(200).json({
      success: true,
      data: catalog,
      posters: catalog.posters,
      categories: catalog.categories,
      franchises: catalog.franchises,
      settings: catalog.settings,
      count: catalog.count,
      updatedAt: catalog.updatedAt
    });
  } catch (err) {
    console.error('[API Error] GET /api/catalog:', err);
    if (typeof res.setHeader === 'function') res.setHeader('Cache-Control', 'no-store, private');
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: 'Error al obtener el catálogo.', details: err.message });
  }
});

// ── GET /api/catalog/franchises (Public — All official franchises) ───────────
router.get('/catalog/franchises', async (req, res, next) => {
  try {
    const franchises = await getAllFranchises();
    return res.status(200).json({
      success: true,
      data: franchises,
      count: franchises.length,
      franchises
    });
  } catch (err) {
    console.error('[API Error] GET /api/catalog/franchises:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: 'Error al obtener las franquicias.', details: err.message });
  }
});

// ── POST /api/catalog/franchises (Admin — Upsert franchise) ──────────────────
router.post('/catalog/franchises', requireAuth, validate(franchiseCreateSchema), async (req, res, next) => {
  try {
    let { id, slug, name, img, imageUrl, category } = req.body;

    let finalImage = imageUrl || img;
    if (finalImage && typeof finalImage === 'string' && finalImage.startsWith('data:image/')) {
      const cleanSlug = (slug || id || name).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const buffer = dataUrlToBuffer(finalImage);
      const processed = await processImageBuffer(buffer, `franchise-${cleanSlug}`);
      finalImage = processed.image;
    }

    const franchise = await upsertFranchise({ id, slug, name, imageUrl: finalImage, category });
    return res.status(200).json({
      success: true,
      data: franchise,
      franchise
    });
  } catch (err) {
    console.error('[API Error] POST /api/catalog/franchises:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: 'Error al guardar la franquicia.', details: err.message });
  }
});

// ── DELETE /api/catalog/franchises/:id (Admin — Delete franchise) ─────────────
router.delete('/catalog/franchises/:id', requireAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    await deleteFranchise(id);
    return res.status(200).json({ success: true, message: 'Franquicia eliminada con éxito.' });
  } catch (err) {
    console.error('[API Error] DELETE /api/catalog/franchises/:id:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: 'Error al eliminar la franquicia.', details: err.message });
  }
});

// ── GET /api/catalog/categories (Public — All categories with count) ──────────
router.get('/catalog/categories', async (req, res, next) => {
  try {
    const categories = await getAllCategories();
    return res.status(200).json({
      success: true,
      data: categories,
      count: categories.length,
      categories
    });
  } catch (err) {
    console.error('[API Error] GET /api/catalog/categories:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: 'Error al obtener las categorías.', details: err.message });
  }
});

// ── POST /api/catalog/categories (Admin — Upsert category) ────────────────────
router.post('/catalog/categories', requireAuth, validate(categoryCreateSchema), async (req, res, next) => {
  try {
    const { id, name, icon } = req.body;
    const categories = await upsertCategory({ id: id || name, name, icon });
    return res.status(200).json({
      success: true,
      data: categories,
      categories
    });
  } catch (err) {
    console.error('[API Error] POST /api/catalog/categories:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: 'Error al guardar la categoría.', details: err.message });
  }
});

// ── DELETE /api/catalog/categories/:id (Admin — Delete category) ──────────────
router.delete('/catalog/categories/:id', requireAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    const categories = await deleteCategory(id);
    return res.status(200).json({ success: true, message: 'Categoría eliminada con éxito.', categories });
  } catch (err) {
    console.error('[API Error] DELETE /api/catalog/categories/:id:', err);
    const statusCode = err.statusCode || 400;
    if (statusCode >= 500 && process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(statusCode).json({ success: false, error: err.message });
  }
});

// ── GET /api/catalog/posters (Public / Admin listing with Cursor Pagination) ──
router.get('/catalog/posters', async (req, res, next) => {
  try {
    const {
      categoria,
      franchiseId,
      search,
      onlyFeatured,
      includeUnpublished: includeUnpublishedQuery,
      orderBy,
      order,
      cursor,
      take,
    } = req.query;

    const wantsUnpublished = includeUnpublishedQuery === 'true';

    if (wantsUnpublished && !isRequestAuthorizedAdmin(req)) {
      return res.status(401).json({
        success: false,
        error: 'Acceso no autorizado. Se requiere sesión de administrador para consultar obras no publicadas.'
      });
    }

    const result = await getAllPosters({
      categoria,
      franchiseId,
      search,
      onlyFeatured: onlyFeatured === 'true',
      includeUnpublished: wantsUnpublished,
      orderBy,
      order,
      cursor,
      take,
    });

    const postersList = (result && !Array.isArray(result) && result.posters) ? result.posters : (Array.isArray(result) ? result : []);
    const totalCount = (result && typeof result.count === 'number') ? result.count : postersList.length;

    return res.status(200).json({
      success: true,
      data: postersList,
      posters: postersList,
      count: totalCount,
      ...(result && result.nextCursor ? { nextCursor: result.nextCursor } : {}),
      ...(result && result.hasMore !== undefined ? { hasMore: result.hasMore } : {})
    });
  } catch (err) {
    console.error('[API Error] GET /api/catalog/posters:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: 'Error al consultar pósters en la base de datos.', details: err.message });
  }
});

// ── GET /api/catalog/posters/:id (Public details) ────────────────────────────
router.get('/catalog/posters/:id', async (req, res, next) => {
  try {
    const poster = await getPosterById(req.params.id);
    if (!poster) {
      return res.status(404).json({ success: false, error: 'Póster no encontrado.' });
    }

    // Privacidad estricta: si la obra no está publicada, requerir credenciales de admin
    if (!poster.isPublished && !isRequestAuthorizedAdmin(req)) {
      return res.status(404).json({ success: false, error: 'Póster no encontrado.' });
    }

    return res.status(200).json({
      success: true,
      data: poster,
      poster
    });
  } catch (err) {
    console.error('[API Error] GET /api/catalog/posters/:id:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: 'Error al obtener el póster.', details: err.message });
  }
});

function validateAndSanitizePosterInput(data) {
  if (!data || typeof data !== 'object') {
    const err = new Error('Cuerpo de la petición inválido.');
    err.statusCode = 400;
    throw err;
  }

  const title = String(data.title || data.titulo || '').trim();
  if (!title) {
    const err = new Error('El título del póster es obligatorio.');
    err.statusCode = 400;
    throw err;
  }

  return {
    ...data,
    title,
    titulo: title,
    subtitle: data.subtitle != null ? String(data.subtitle).trim() : null,
    subtitulo: data.subtitulo != null ? String(data.subtitulo).trim() : (data.subtitle != null ? String(data.subtitle).trim() : null),
    description: data.description != null ? String(data.description).trim() : '',
    descripcion: data.descripcion != null ? String(data.descripcion).trim() : '',
    category: data.category || data.categoria || 'GENERAL',
    categoria: data.categoria || data.category || 'GENERAL',
    minPrice: data.minPrice != null && !isNaN(Number(data.minPrice)) ? Number(data.minPrice) : (data.precioMinimo != null && !isNaN(Number(data.precioMinimo)) ? Number(data.precioMinimo) : null),
    precioMinimo: data.precioMinimo != null && !isNaN(Number(data.precioMinimo)) ? Number(data.precioMinimo) : (data.minPrice != null && !isNaN(Number(data.minPrice)) ? Number(data.minPrice) : null),
    isFeatured: Boolean(data.isFeatured),
    isPublished: data.isPublished !== false,
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    availableSizes: Array.isArray(data.availableSizes) ? data.availableSizes : undefined,
    sizes: Array.isArray(data.sizes) ? data.sizes : undefined
  };
}

// ── POST /api/catalog/posters (Protected Admin - Create Poster) ─────────────
router.post('/catalog/posters', requireAuth, validate(posterCreateSchema), async (req, res) => {
  try {
    const posterData = validateAndSanitizePosterInput(req.body);

    // Procesa imagen base64 si está presente
    let image = posterData.image || posterData.imageUrl;
    let thumb = posterData.thumb || posterData.thumbUrl;

    if (image && image.startsWith('data:image/')) {
      const cleanId = (posterData.id || 'obra-' + Date.now()).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const buffer = dataUrlToBuffer(image);
      const processed = await processImageBuffer(buffer, cleanId);
      image = processed.image;
      thumb = processed.thumb;
    }

    const savedPoster = await upsertPosterFromAdmin({
      ...posterData,
      image,
      thumb,
    });

    return res.status(201).json({
      success: true,
      message: 'Póster creado exitosamente en PostgreSQL.',
      data: savedPoster,
      poster: savedPoster
    });
  } catch (err) {
    console.error('[API Error] POST /api/catalog/posters:', err);
    const status = err.statusCode || 500;
    if (status >= 500 && process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(status).json({ success: false, error: err.message || 'Error al crear el póster en la base de datos.' });
  }
});

// ── PUT /api/catalog/posters/:id (Protected Admin - Update Poster) ────────────
router.put('/catalog/posters/:id', requireAuth, validate(posterUpdateSchema), async (req, res) => {
  try {
    const { id } = req.params;
    const posterData = validateAndSanitizePosterInput(req.body);

    const existing = await getPosterById(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: `Póster con ID "${id}" no encontrado.` });
    }

    let image = posterData.image || posterData.imageUrl || existing.imageUrl;
    let thumb = posterData.thumb || posterData.thumbUrl || existing.thumbUrl;

    if (image && image.startsWith('data:image/')) {
      const cleanId = (id || 'obra-' + Date.now()).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const buffer = dataUrlToBuffer(image);
      const processed = await processImageBuffer(buffer, cleanId);
      image = processed.image;
      thumb = processed.thumb;
    }

    // Si la imagen cambió, eliminamos la anterior de Google Cloud Storage
    if (existing.imageUrl && image && existing.imageUrl !== image) {
      await deleteFromGCS(existing.imageUrl);
    }
    if (existing.thumbUrl && thumb && existing.thumbUrl !== thumb) {
      await deleteFromGCS(existing.thumbUrl);
    }

    const updatedPoster = await upsertPosterFromAdmin({
      ...posterData,
      id: existing.id,
      legacyId: existing.legacyId,
      image,
      thumb,
    });

    return res.status(200).json({
      success: true,
      message: 'Póster actualizado exitosamente en PostgreSQL.',
      data: updatedPoster,
      poster: updatedPoster
    });
  } catch (err) {
    console.error(`[API Error] PUT /api/catalog/posters/${req.params.id}:`, err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: 'Error al actualizar el póster en la base de datos.', details: err.message });
  }
});

// ── PATCH /api/catalog/posters/:id (Protected Admin - Partial Update) ────────
router.patch('/catalog/posters/:id', requireAuth, validate(posterPatchSchema), async (req, res) => {
  try {
    const { id } = req.params;
    const { estado, status, isFeatured, isPublished } = req.body;
    const finalEstado = estado || status;

    const existing = await getPosterById(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: `Póster con ID "${id}" no encontrado.` });
    }

    let updatedPoster;
    if (finalEstado !== undefined) {
      updatedPoster = await updatePosterStatus(existing.id, finalEstado);
    } else {
      updatedPoster = await upsertPosterFromAdmin({
        ...existing,
        id: existing.id,
        ...(isFeatured !== undefined && { isFeatured }),
        ...(isPublished !== undefined && { isPublished }),
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Póster actualizado parcialmente en PostgreSQL.',
      data: updatedPoster,
      poster: updatedPoster
    });
  } catch (err) {
    console.error(`[API Error] PATCH /api/catalog/posters/${req.params.id}:`, err);
    const status = err.statusCode || 500;
    if (status >= 500 && process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(status).json({ success: false, error: err.message || 'Error al actualizar el póster.' });
  }
});

// ── DELETE /api/catalog/posters/:id (Protected Admin - Delete Poster) ────────
router.delete('/catalog/posters/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await getPosterById(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: `Póster con ID "${id}" no encontrado.` });
    }

    // Limpieza de imágenes en GCS y local si aplica
    if (existing.imageUrl) await deleteFromGCS(existing.imageUrl);
    if (existing.thumbUrl) await deleteFromGCS(existing.thumbUrl);

    await deletePoster(existing.id);

    return res.status(200).json({
      success: true,
      message: 'Póster eliminado correctamente de PostgreSQL.'
    });
  } catch (err) {
    console.error(`[API Error] DELETE /api/catalog/posters/${req.params.id}:`, err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: 'Error al eliminar el póster de la base de datos.', details: err.message });
  }
});

// ── GET /api/catalog/settings (Public — Store settings) ──────────────────────
router.get('/catalog/settings', async (req, res) => {
  try {
    const settings = await getStoreSettings();
    return res.status(200).json({ success: true, settings });
  } catch (err) {
    console.error('[API Error] GET /api/catalog/settings:', err);
    return res.status(500).json({ success: false, error: 'Error al obtener la configuración.' });
  }
});

// ── PUT /api/catalog/settings & POST /api/settings/save (Protected Admin) ────
const handleSaveStoreSettings = async (req, res) => {
  try {
    const payload = req.body?.settings || req.body || {};
    const settings = await updateStoreSettings(payload);
    return res.status(200).json({
      success: true,
      settings,
      updatedAt: settings.updatedAt
    });
  } catch (err) {
    console.error('[API Error] Save Store Settings:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ success: false, error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ success: false, error: err.message });
  }
};

router.put('/catalog/settings', requireAuth, handleSaveStoreSettings);
router.post('/settings/save', requireAuth, handleSaveStoreSettings);

// ── POST /api/catalog/save (Protected Admin) ─────────────────────────────────
// Persists catalog items or metadata directly to PostgreSQL via Prisma.
router.post('/catalog/save', requireAuth, async (req, res) => {
  try {
    const { posters = [], categories, franchises, settings } = req.body || {};
    if (!Array.isArray(posters)) {
      return res.status(400).json({ error: 'posters must be an array' });
    }

    // Procesamiento por lotes secuenciales (chunks de 3) para no saturar el Connection Pool de PostgreSQL
    const BATCH_SIZE = 3;
    const processedPosters = [];

    const processSinglePoster = async (p) => {
      const cleanPoster = { ...p };
      const cleanId = (cleanPoster.id || 'obra-' + Date.now()).toLowerCase().replace(/[^a-z0-9]+/g, '-');

      // Convert full image base64 if present
      if (cleanPoster.image && cleanPoster.image.startsWith('data:image/')) {
        try {
          const buffer = dataUrlToBuffer(cleanPoster.image);
          const { image, thumb } = await processImageBuffer(buffer, cleanId);
          cleanPoster.image = image;
          cleanPoster.thumb = thumb;
        } catch (e) {
          console.warn('[Deco Storage] Failed to convert base64 image:', e.message);
        }
      }

      try {
        return await upsertPosterFromAdmin(cleanPoster);
      } catch (prismaErr) {
        console.warn(`[Prisma Sync] Failed to upsert poster ${cleanPoster.id}:`, prismaErr.message);
        return cleanPoster;
      }
    };

    for (let i = 0; i < posters.length; i += BATCH_SIZE) {
      const batch = posters.slice(i, i + BATCH_SIZE);
      const batchResults = await Promise.all(batch.map(p => processSinglePoster(p)));
      processedPosters.push(...batchResults);
    }

    if (Array.isArray(categories) && categories.length > 0) {
      for (const cat of categories) {
        if (cat && (cat.id || cat.name) && cat.id !== 'TODOS') {
          await upsertCategory({ id: cat.id || cat.name, name: cat.name || cat.id, icon: cat.icon });
        }
      }
    }

    if (Array.isArray(franchises) && franchises.length > 0) {
      for (const fr of franchises) {
        if (fr && (fr.slug || fr.id || fr.name) && fr.name) {
          await upsertFranchise(fr);
        }
      }
    }

    if (settings) {
      await updateStoreSettings(settings);
    }

    // Si solo se guardaron metadatos (posters vacío), evitamos descargar las 546 obras innecesariamente
    if (posters.length === 0) {
      const [updatedCategories, updatedFranchises, updatedSettings] = await Promise.all([
        getAllCategories(),
        getAllFranchises(),
        getStoreSettings()
      ]);
      const updatedAt = new Date().toISOString();
      return res.status(200).json({
        success:   true,
        count:     0,
        updatedAt,
        catalog: {
          categories: updatedCategories,
          franchises: updatedFranchises,
          settings:   updatedSettings,
          updatedAt
        }
      });
    }

    const updatedCatalog = await getFullCatalog();
    console.log(`[PostgreSQL DB] Persisted ${processedPosters.length} posters to PostgreSQL.`);

    return res.status(200).json({
      success:   true,
      count:     processedPosters.length,
      updatedAt: updatedCatalog.updatedAt,
      catalog:   updatedCatalog
    });
  } catch (err) {
    console.error('[API Error] POST /api/catalog/save:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /api/catalog/upload (Protected Admin) ───────────────────────────────
// Converts multipart buffer or base64 data URL to WebP and uploads to GCS.
router.post('/catalog/upload', requireAuth, (req, res, next) => {
  // Soporta tanto multipart/form-data como application/json
  if (req.is('multipart/form-data')) {
    upload.single('file')(req, res, next);
  } else {
    next();
  }
}, async (req, res) => {
  try {
    const posterId = req.body?.posterId || req.query?.posterId;
    const cleanId = (posterId || 'obra-' + Date.now()).toLowerCase().replace(/[^a-z0-9]+/g, '-');

    let buffer = null;

    if (req.file && req.file.buffer) {
      // Flujo Multipart con multer.memoryStorage()
      buffer = req.file.buffer;
    } else if (req.body?.dataUrl) {
      // Flujo Base64 Data URL
      buffer = dataUrlToBuffer(req.body.dataUrl);
    } else {
      return res.status(400).json({ error: 'Falta la imagen (archivo en campo "file" o propiedad "dataUrl").' });
    }

    const { image, thumb } = await processImageBuffer(buffer, cleanId);

    return res.status(200).json({ success: true, image, thumb });
  } catch (err) {
    console.error('[API Error] POST /api/catalog/upload:', err);
    const status = err.statusCode || 500;
    if (status >= 500 && process.env.NODE_ENV === 'production') {
      return res.status(500).json({ error: 'Error interno del servidor.' });
    }
    return res.status(status).json({ error: err.message });
  }
});

// ── POST /api/catalog/delete-image (Protected Admin) ────────────────────────
// Removes WebP files from Google Cloud Storage or legacy local disk with strict anti-traversal validation.
router.post('/catalog/delete-image', requireAuth, async (req, res) => {
  try {
    const { imagePath, thumbPath } = req.body;

    const sanitizeAndValidateLocalPath = (rawPath) => {
      if (!rawPath || typeof rawPath !== 'string') return null;

      // 1. Detección inmediata de secuencias relativas "../", null bytes o encoding malicioso (CWE-22)
      let decoded = rawPath;
      try {
        decoded = decodeURIComponent(rawPath);
      } catch (e) {
        const err = new Error('Ruta inválida: secuencias relativas "../" o caracteres nulos no permitidos.');
        err.statusCode = 400;
        throw err;
      }

      if (rawPath.includes('..') || rawPath.includes('\0') || decoded.includes('..') || decoded.includes('\0')) {
        const err = new Error('Ruta inválida: secuencias relativas "../" o caracteres nulos no permitidos.');
        err.statusCode = 400;
        throw err;
      }

      // Solo procesar si apunta al prefijo de uploads locales
      if (!rawPath.startsWith('/posters/uploads/')) {
        return null;
      }

      // 2. Extraer subruta relativa dentro del directorio de uploads
      const subPath = rawPath.replace(/^\/?posters\/uploads\/?/, '');

      // 3. Resolución canónica estricta dentro de UPLOADS_DIR
      const canonicalBase = path.resolve(UPLOADS_DIR);
      const resolvedTarget = path.resolve(canonicalBase, subPath);

      // 4. Verificación de contención estricta de frontera
      const relative = path.relative(canonicalBase, resolvedTarget);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        const err = new Error('Acceso denegado: el archivo reside fuera del directorio de uploads permitido.');
        err.statusCode = 403;
        throw err;
      }

      return resolvedTarget;
    };

    // 1. Limpieza en Google Cloud Storage si es URL de GCS
    if (imagePath && imagePath.startsWith('https://storage.googleapis.com/')) {
      await deleteFromGCS(imagePath);
    }
    if (thumbPath && thumbPath.startsWith('https://storage.googleapis.com/')) {
      await deleteFromGCS(thumbPath);
    }

    // 2. Limpieza en disco local con validación canónica estricta anti-traversal
    const safeImageFile = sanitizeAndValidateLocalPath(imagePath);
    if (safeImageFile && fs.existsSync(safeImageFile)) {
      const stat = fs.statSync(safeImageFile);
      if (stat.isFile()) fs.unlinkSync(safeImageFile);
    }

    const safeThumbFile = sanitizeAndValidateLocalPath(thumbPath);
    if (safeThumbFile && fs.existsSync(safeThumbFile)) {
      const stat = fs.statSync(safeThumbFile);
      if (stat.isFile()) fs.unlinkSync(safeThumbFile);
    }

    return res.status(200).json({ success: true });
  } catch (e) {
    const statusCode = e.statusCode || 500;
    if (statusCode >= 500 && process.env.NODE_ENV === 'production') {
      return res.status(500).json({ error: 'Error interno del servidor.' });
    }
    return res.status(statusCode).json({ error: e.message });
  }
});

// ── POST /api/catalog/clean-orphans (Protected Admin) ────────────────────────
// Audits GCS bucket against PostgreSQL posters table and deletes unreferenced orphan files.
router.post('/catalog/clean-orphans', requireAuth, async (req, res) => {
  try {
    const { getStorageClient, BUCKET_NAME } = await import('../services/gcsService.js');
    const { prisma } = await import('../services/catalogService.js');

    const client = getStorageClient();
    if (!client) {
      return res.status(500).json({ error: 'Google Cloud Storage client not configured.' });
    }

    // 1. Obtener todas las URLs de imágenes y thumbnails activas en la BD
    const activePosters = await prisma.poster.findMany({
      select: { imageUrl: true, thumbUrl: true }
    });
    const activeFranchises = await prisma.franchise.findMany({
      select: { imageUrl: true }
    });

    const activeSet = new Set();
    activePosters.forEach(p => {
      if (p.imageUrl) activeSet.add(p.imageUrl);
      if (p.thumbUrl) activeSet.add(p.thumbUrl);
    });
    activeFranchises.forEach(f => {
      if (f.imageUrl) activeSet.add(f.imageUrl);
    });

    // 2. Listar todos los archivos en GCS
    const bucket = client.bucket(BUCKET_NAME);
    const [files] = await bucket.getFiles({ prefix: 'posters/' });

    let deletedCount = 0;
    const deletedFiles = [];

    for (const file of files) {
      const publicUrl = `https://storage.googleapis.com/${BUCKET_NAME}/${file.name}`;
      if (!activeSet.has(publicUrl)) {
        await file.delete();
        deletedCount++;
        deletedFiles.push(file.name);
      }
    }

    return res.status(200).json({
      success: true,
      scannedFiles: files.length,
      deletedCount,
      deletedFiles,
      message: `Higienización completada. Se eliminaron ${deletedCount} archivos huérfanos de Google Cloud Storage.`
    });
  } catch (err) {
    console.error('[API Error] POST /api/catalog/clean-orphans:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ error: 'Error al limpiar archivos huérfanos.', details: err.message });
  }
});

// ── GET /api/catalog/embeddings-status (Public / Admin) ──────────────────────
// Returns vectorization metrics for RAG engine using lightweight PostgreSQL counts
router.get('/catalog/embeddings-status', async (req, res) => {
  try {
    const { prisma } = await import('../services/catalogService.js');

    const [total, synced, withTagsCount] = await Promise.all([
      prisma.poster.count(),
      prisma.poster.count({
        where: { NOT: { embedding: { isEmpty: true } } }
      }),
      prisma.poster.count({
        where: { NOT: { tags: { isEmpty: true } } }
      })
    ]);

    const pending = Math.max(0, total - synced);

    return res.status(200).json({
      success: true,
      total,
      synced,
      pending,
      withTagsCount,
      isFullySynced: pending === 0
    });
  } catch (err) {
    console.error('[API Error] GET /api/catalog/embeddings-status:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /api/catalog/sync-embeddings (Protected Admin) ──────────────────────
// Triggers automatic batch vectorization of all pending posters (or forced re-indexing)
router.post('/catalog/sync-embeddings', requireAuth, async (req, res) => {
  try {
    const { syncPendingEmbeddings } = await import('../services/embeddingService.js');
    const force = req.body?.force === true;
    const purgeTags = req.body?.purgeTags === true;
    const result = await syncPendingEmbeddings(undefined, 16, force, purgeTags);
    return res.status(200).json(result);
  } catch (err) {
    console.error('[API Error] POST /api/catalog/sync-embeddings:', err);
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ error: 'Error interno del servidor.' });
    }
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /api/catalog/analyze-poster-image (Admin — AI Vision Auto-Fill) ──
router.post('/catalog/analyze-poster-image', requireAuth, async (req, res) => {
  try {
    const { dataUrl, imageUrl, hint, fileName } = req.body || {};
    if (!dataUrl && !imageUrl) {
      return res.status(400).json({
        error: 'Debes proporcionar un "dataUrl" en base64 o una "imageUrl" válida para el análisis.'
      });
    }

    const result = await analyzePosterImageWithVision({
      dataUrl,
      imageUrl,
      hint: typeof hint === 'string' ? hint.slice(0, 200) : '',
      fileName: typeof fileName === 'string' ? fileName.slice(0, 160) : ''
    });
    return res.status(200).json({
      success: true,
      analysis: result
    });
  } catch (err) {
    console.error('[API Error] POST /api/catalog/analyze-poster-image:', err);
    return res.status(500).json({ error: err.message || 'Error al analizar la imagen con IA.' });
  }
});

export default router;

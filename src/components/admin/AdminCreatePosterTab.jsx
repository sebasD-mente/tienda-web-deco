import React, { useState, useRef, useEffect } from 'react';
import {
  Plus, Edit3, Check, Upload, Trash2,
  Image as ImageIcon, AlertCircle, Sparkles, Loader2
} from 'lucide-react';
import { OFFICIAL_SIZES } from '../../data/catalogData';
import { optimizeImageFile } from '../../utils/imageOptimizer';
import { apiUploadPosterImage, apiDeletePosterImage, apiAnalyzePosterImage } from '../../utils/apiClient';

export default function AdminCreatePosterTab({
  editingPoster = null,
  categories    = [],
  franchises    = [],
  onSavePoster,
  onCancel,
  onShowToast
}) {
  const activeCategories = categories.filter(c => c.id !== 'TODOS');
  const initialCategory = editingPoster 
    ? (editingPoster.categoria || editingPoster.category || '')
    : (activeCategories[0]?.id || '');

  const [pgId,  setPgId]  = useState(() => editingPoster?.id || null);
  const [legId, setLegId] = useState(() => editingPoster?.legacyId || null);

  // ── Campos del formulario ────────────────────────────────────────────────────
  const [title,        setTitle]        = useState(() => editingPoster?.titulo || editingPoster?.title || '');
  const [subtitle,     setSubtitle]     = useState(() => editingPoster?.subtitulo || editingPoster?.subtitle || '');
  const [category,     setCategory]     = useState(() => initialCategory);
  const [franchiseId,  setFranchiseId]  = useState(() => editingPoster?.franchiseId || editingPoster?.franchise || '');
  const [description,  setDescription]  = useState(() => editingPoster?.descripcion || editingPoster?.description || '');
  const [tagsInput,    setTagsInput]    = useState(() => (editingPoster?.tags || []).join(', '));
  const [isFeatured,   setIsFeatured]   = useState(() => !!editingPoster?.isFeatured);
  const [rating,       setRating]       = useState(() => editingPoster?.rating || 5.0);
  const [reviewsCount, setReviewsCount] = useState(() => editingPoster?.reviewsCount || 30);

  // Tamaños
  const STANDARD_5_SIZES = ['MINI', 'PEQUENO', 'MEDIANO', 'GRANDE', 'GIGANTE'];
  const [selectedSizeIds, setSelectedSizeIds] = useState(() => {
    if (Array.isArray(editingPoster?.sizes) && editingPoster.sizes.length > 0) {
      return editingPoster.sizes.map(s => s.sizeId || s.id);
    }
    if (Array.isArray(editingPoster?.availableSizes) && editingPoster.availableSizes.length > 0) {
      return editingPoster.availableSizes;
    }
    return STANDARD_5_SIZES;
  });

  // ── Estado de imagen ─────────────────────────────────────────────────────────
  const [imageUrl,    setImageUrl]    = useState(() => editingPoster?.imageUrl || editingPoster?.image || '');
  const [thumbUrl,    setThumbUrl]    = useState(() => editingPoster?.thumbUrl || editingPoster?.thumb || '');
  const [imageMeta,   setImageMeta]   = useState(null);
  const [_base64Full, set_base64Full] = useState('');  // temporal, no se envía a PG

  const [isOptimizing, setIsOptimizing] = useState(false);
  const [isUploading,  setIsUploading]  = useState(false);
  const [isSaving,     setIsSaving]     = useState(false);
  const [isAnalyzingAI, setIsAnalyzingAI] = useState(false);
  const [aiHint,        setAiHint]        = useState('');
  const [aiMeta,        setAiMeta]        = useState(null);

  const fileInputRef = useRef(null);
  const aiHintInputRef = useRef(null);
  const prevEditingIdRef = useRef(editingPoster?.id || null);

  // ── Populate form ONLY when editingPoster reference actually switches ────────
  useEffect(() => {
    const currentId = editingPoster?.id || null;
    if (currentId !== prevEditingIdRef.current) {
      prevEditingIdRef.current = currentId;
      if (editingPoster) {
        setPgId(editingPoster.id || null);
        setLegId(editingPoster.legacyId || null);
        setTitle(editingPoster.titulo || editingPoster.title || '');
        setSubtitle(editingPoster.subtitulo || editingPoster.subtitle || '');
        setCategory(editingPoster.categoria || editingPoster.category || activeCategories[0]?.id || '');
        setFranchiseId(editingPoster.franchiseId || editingPoster.franchise || '');
        setDescription(editingPoster.descripcion || editingPoster.description || '');
        setTagsInput((editingPoster.tags || []).join(', '));
        setIsFeatured(!!editingPoster.isFeatured);
        setRating(editingPoster.rating || 5.0);
        setReviewsCount(editingPoster.reviewsCount || 25);
        setImageUrl(editingPoster.imageUrl || editingPoster.image || '');
        setThumbUrl(editingPoster.thumbUrl || editingPoster.thumb || '');
        set_base64Full('');
        setImageMeta(null);
        setAiHint('');
        setAiMeta(null);
        if (Array.isArray(editingPoster.sizes) && editingPoster.sizes.length > 0) {
          setSelectedSizeIds(editingPoster.sizes.map(s => s.sizeId || s.id));
        } else if (Array.isArray(editingPoster.availableSizes) && editingPoster.availableSizes.length > 0) {
          setSelectedSizeIds(editingPoster.availableSizes);
        } else {
          setSelectedSizeIds(STANDARD_5_SIZES);
        }
      } else {
        resetForm();
      }
    }
  }, [editingPoster]);

  // Asegurar que al abrir la pestaña de crear o editar obra, la vista siempre inicie arriba mostrando la imagen
  useEffect(() => {
    window.scrollTo(0, 0);
    const timer = setTimeout(() => {
      window.scrollTo(0, 0);
    }, 50);
    return () => clearTimeout(timer);
  }, [editingPoster?.id]);

  const resetForm = () => {
    setPgId(null);
    setLegId(null);
    setTitle('');
    setSubtitle('');
    setCategory(activeCategories[0]?.id || '');
    setFranchiseId('');
    setDescription('');
    setTagsInput('');
    setIsFeatured(false);
    setRating(5.0);
    setReviewsCount(30);
    setImageUrl('');
    setThumbUrl('');
    set_base64Full('');
    setImageMeta(null);
    setAiHint('');
    setAiMeta(null);
    setSelectedSizeIds(STANDARD_5_SIZES);
  };

  const toggleSizeId = (id) => {
    if (selectedSizeIds.includes(id)) {
      if (selectedSizeIds.length > 1) {
        setSelectedSizeIds(selectedSizeIds.filter(sId => sId !== id));
      } else {
        onShowToast('Debes seleccionar al menos un tamaño.', 'error');
      }
    } else {
      if (id === 'PORTADA_ALBUM') {
        // Al seleccionar 30 x 30 (Portada de Álbum), deseleccionar automáticamente el resto de tamaños
        setSelectedSizeIds(['PORTADA_ALBUM']);
      } else {
        // Si se selecciona un tamaño estándar, deseleccionar automáticamente PORTADA_ALBUM si estaba activo
        const withoutAlbum = selectedSizeIds.filter(sId => sId !== 'PORTADA_ALBUM');
        setSelectedSizeIds([...withoutAlbum, id]);
      }
    }
  };

  // ── Flujo de imagen: 2 pasos ─────────────────────────────────────────────────
  //
  // PASO 1 — Selección y optimización local (Canvas API):
  //   El archivo se optimiza en el navegador a un tamaño manejable.
  //   El resultado queda en _base64Full para ser enviado al servidor en PASO 2.
  //
  // PASO 2 — Subida al servidor (Sharp → WebP):
  //   Se ejecuta inmediatamente después del PASO 1.
  //   Si hay un pgId (modo edición), usamos el UUID de PostgreSQL como nombre de archivo.
  //   Si es un póster nuevo, usamos un ID temporal basado en el título.
  //   El servidor devuelve { image, thumb } con las rutas finales en el SSD.
  //   En ese momento setImageUrl/setThumbUrl se actualizan y _base64Full se limpia.
  //
  // RESULTADO: En el submit, imageUrl/thumbUrl ya son URLs del VPS SSD — nunca base64.

  // ── Análisis de Visión IA ────────────────────────────────────────────────────
  const handleAnalyzeWithAI = async (sourceImage, extraOptions = {}) => {
    const target = sourceImage || _base64Full || imageUrl;
    if (!target) {
      onShowToast('Selecciona o sube una imagen primero para analizarla con IA.', 'info');
      return;
    }

    const effectiveHint = (extraOptions.hint !== undefined ? extraOptions.hint : aiHint).trim();
    const effectiveFileName = extraOptions.fileName !== undefined
      ? extraOptions.fileName
      : (imageMeta?.name || '');

    setIsAnalyzingAI(true);
    try {
      const res = await apiAnalyzePosterImage(target, {
        hint: effectiveHint,
        fileName: effectiveFileName
      });
      if (res?.success && res.analysis) {
        const {
          title: aiTitle,
          subtitle: aiSubtitle,
          description: aiDesc,
          category: aiCat,
          franchiseId: aiFranchise,
          confidence: aiConfidence = 'high',
          uncertaintyNote: aiUncertaintyNote = '',
          groundedWithSearch: aiGrounded = false,
          modelUsed: aiModelUsed = ''
        } = res.analysis;

        if (aiTitle) setTitle(aiTitle);
        if (aiSubtitle !== undefined) setSubtitle(aiSubtitle || '');
        if (aiDesc) setDescription(aiDesc);
        if (aiCat && activeCategories.some(c => c.id === aiCat)) {
          setCategory(aiCat);
        }
        if (aiFranchise !== undefined) {
          setFranchiseId(aiFranchise || '');
        }

        setAiMeta({
          confidence: aiConfidence,
          uncertaintyNote: aiUncertaintyNote,
          groundedWithSearch: Boolean(aiGrounded),
          modelUsed: aiModelUsed
        });

        if (aiConfidence === 'low') {
          onShowToast('⚠️ La IA detectó baja confianza (imagen sin texto identificable). Escribe una pista rápida y pulsa Regenerar con IA.', 'info');
        } else if (aiGrounded) {
          onShowToast('✨ Ficha verificada con IA y búsqueda web. Revisa los datos y elige los tamaños.', 'success');
        } else {
          onShowToast('✨ Ficha autocompletada con IA. Revisa los datos y elige los tamaños.', 'success');
        }
      } else {
        onShowToast('La IA no pudo procesar la imagen en este intento.', 'error');
      }
    } catch (err) {
      console.warn('[AdminCreatePosterTab] Error en análisis con IA:', err.message);
      onShowToast('Aviso de IA: ' + err.message, 'error');
    } finally {
      setIsAnalyzingAI(false);
    }
  };

  const handleImageFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      // PASO 1: Optimización local
      setIsOptimizing(true);
      setAiMeta(null);
      const result = await optimizeImageFile(file);
      set_base64Full(result.fullDataUrl);
      setImageMeta({
        originalSize: result.originalSizeKB,
        dimensions:   `${result.optimizedWidth}x${result.optimizedHeight}px`,
        name:         result.fileName
      });
      setIsOptimizing(false);

      // Disparo automático y paralelo de Visión IA mientras la imagen se sube a GCS/VPS
      handleAnalyzeWithAI(result.fullDataUrl, {
        fileName: result.fileName,
        hint: aiHint
      });

      // PASO 2: Subida al VPS con Sharp
      setIsUploading(true);

      // Si ya se había subido una imagen temporal en esta sesión que no era la original, purgarla de GCS
      if (imageUrl && (!editingPoster || (imageUrl !== editingPoster.image && imageUrl !== editingPoster.imageUrl))) {
        apiDeletePosterImage(imageUrl, thumbUrl).catch(() => {});
      }

      // Usamos el UUID de PG si existe (modo edición), o generamos un ID temporal
      const uploadId = pgId
        ? pgId
        : (title || 'obra').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36);

      const uploadRes = await apiUploadPosterImage(result.fullDataUrl, uploadId);

      if (uploadRes?.success && uploadRes.image) {
        setImageUrl(uploadRes.image);
        setThumbUrl(uploadRes.thumb || uploadRes.image);
        set_base64Full('');  // Limpiar base64 — ya no es necesario
        const storageDestination = uploadRes.image.startsWith('http') ? 'Google Cloud Storage' : 'servidor';
        onShowToast(`¡Imagen optimizada a WebP y guardada en ${storageDestination}!`, 'success');
      } else {
        // El servidor no confirmó la subida — conservar base64 como fallback
        // El backend puede procesar base64 en el POST/PUT si llega así
        onShowToast('Imagen optimizada localmente. Se guardará al publicar.', 'info');
      }
    } catch (err) {
      // Error en la subida independiente — el base64 sigue disponible para el submit
      console.warn('[AdminCreatePosterTab] Subida de imagen falló:', err.message);
      onShowToast('Error al subir imagen: ' + err.message + '. Se intentará al guardar.', 'error');
    } finally {
      setIsOptimizing(false);
      setIsUploading(false);
    }
  };

  // ── Submit ────────────────────────────────────────────────────────────────────
  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!title.trim()) {
      onShowToast('Ingresa un título para la obra.', 'error');
      return;
    }
    const finalImage = imageUrl || _base64Full;
    if (!finalImage) {
      onShowToast('Debes seleccionar o subir una imagen.', 'error');
      return;
    }

    setIsSaving(true);

    const sizesArray = selectedSizeIds
      .map(id => OFFICIAL_SIZES.find(s => s.id === id))
      .filter(Boolean);

    const minPrice = sizesArray.reduce((min, s) => s.price < min ? s.price : min, sizesArray[0]?.price || 25);
    const maxPrice = sizesArray.reduce((max, s) => s.price > max ? s.price : max, sizesArray[0]?.price || 210);

    const tagsArray = tagsInput
      .split(',')
      .map(t => t.trim())
      .filter(t => t.length > 0);

    // Construir el payload normalizado que espera el backend de Prisma.
    // El backend acepta tanto los campos en español (titulo, imageUrl) como
    // en inglés (title, image). Usamos los campos en inglés que es lo que
    // tenemos del formulario, y el servicio catalogService.js los normaliza.
    const posterData = {
      // Si hay pgId, lo incluimos para que el orquestador (catalogStorage) sepa
      // que debe hacer PUT en lugar de POST.
      ...(pgId  && { pgId }),
      ...(legId && { legacyId: legId }),

      title:       title.trim(),
      subtitle:    subtitle.trim(),
      description: description.trim(),
      category,
      franchise:   franchiseId || null,
      franchiseId: franchiseId || null,
      tags:        tagsArray,
      isFeatured,
      rating:      Number(rating) || 5.0,
      reviewsCount: Number(reviewsCount) || 30,

      // Imagen: preferimos URL del VPS SSD; como fallback enviamos base64
      // (el backend lo convertirá a WebP con Sharp)
      image: imageUrl || _base64Full,
      thumb: thumbUrl || imageUrl || _base64Full,

      // Datos de precio calculados en cliente (el backend puede recalcularlos)
      priceDisplay: sizesArray.length === 1
        ? `Q${minPrice.toFixed(0)}`
        : `Desde Q${minPrice.toFixed(0)}`,
      priceRange:   `Q${minPrice.toFixed(0)} - Q${maxPrice.toFixed(0)}`,
      minPrice,
      sizes:        sizesArray,
      availableSizes: selectedSizeIds,
    };

    try {
      await onSavePoster(posterData);
      resetForm();
    } catch (err) {
      // Preservar la imagen y los datos ingresados ante cualquier error del servidor/validación
      console.warn('[AdminCreatePosterTab] Guardado no completado:', err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────────
  const isEditMode = !!pgId;
  const isImageReady = !!(imageUrl || _base64Full);
  const imagePreviewSrc = thumbUrl || imageUrl || _base64Full;

  const handleCancelForm = () => {
    if (imageUrl && (!editingPoster || (imageUrl !== editingPoster.image && imageUrl !== editingPoster.imageUrl))) {
      apiDeletePosterImage(imageUrl, thumbUrl).catch(() => {});
    }
    resetForm();
    window.scrollTo(0, 0);
    if (onCancel) onCancel();
  };

  return (
    <div style={{ maxWidth: '960px', margin: '0 auto' }}>
      <div className="glass-card" style={{ padding: 'clamp(18px, 4vw, 32px)', marginBottom: '30px' }}>

        {/* Form Header */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '24px',
          paddingBottom: '16px',
          borderBottom: '1px solid rgba(0, 242, 254, 0.2)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {isEditMode ? <Edit3 size={24} color="var(--accent-cyan)" /> : <Plus size={24} color="var(--accent-cyan)" />}
            <h2 style={{ fontSize: 'clamp(1.2rem, 3vw, 1.5rem)', fontWeight: 800, color: '#fff', margin: 0 }}>
              {isEditMode ? 'Editar Obra en el Catálogo' : 'Agregar Nueva Obra al Catálogo'}
            </h2>
          </div>

          {isEditMode && (
            <button
              type="button"
              onClick={handleCancelForm}
              className="btn-secondary"
              style={{ padding: '6px 14px', fontSize: '0.78rem' }}
            >
              Cancelar Edición
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit}>

          {/* 1. Image Upload */}
          <div style={{ marginBottom: '24px' }}>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 900, color: 'var(--accent-cyan)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' }}>
              1. Fotografía / Imagen de la Obra (Auto-Optimizada a WebP):
            </label>

            <input
              type="file"
              ref={fileInputRef}
              onChange={handleImageFileChange}
              accept="image/png, image/jpeg, image/webp"
              style={{ display: 'none' }}
            />

            {isImageReady ? (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '16px',
                background: 'rgba(0, 242, 254, 0.05)',
                border: '1px solid rgba(0, 242, 254, 0.3)',
                borderRadius: '12px',
                padding: '12px',
                flexWrap: 'wrap'
              }}>
                <img
                  src={imagePreviewSrc}
                  alt="Preview"
                  style={{ width: '80px', height: '80px', objectFit: 'cover', borderRadius: '8px', border: '1px solid var(--accent-cyan)' }}
                />
                <div style={{ flex: 1, minWidth: '200px' }}>
                  <div style={{ fontSize: '0.85rem', fontWeight: 800, color: '#fff', marginBottom: '4px' }}>
                    {imageMeta?.name || (imageUrl?.startsWith('http') ? 'Google Cloud Storage (Cloud)' : (imageUrl ? 'Imagen en Servidor' : 'Imagen optimizada localmente'))}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
                    {imageMeta
                      ? `${imageMeta.dimensions} • ${imageMeta.originalSize} KB`
                      : imageUrl
                        ? `📍 ${imageUrl}`
                        : 'Pendiente de guardado'}
                  </div>
                  {/* Indicador de estado de imagen */}
                  {imageUrl && (
                    <div style={{ fontSize: '0.7rem', color: '#00f2fe', marginTop: '4px', fontWeight: 700 }}>
                      {imageUrl.startsWith('http') ? '✓ Guardada en Google Cloud Storage' : '✓ Guardada en servidor'}
                    </div>
                  )}
                  {!imageUrl && _base64Full && (
                    <div style={{ fontSize: '0.7rem', color: '#f59e0b', marginTop: '4px', fontWeight: 700 }}>
                      ⚠ En memoria — se guardará al publicar
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => handleAnalyzeWithAI(_base64Full || imageUrl, { hint: aiHint })}
                      className="btn-secondary"
                      style={{
                        padding: '4px 12px',
                        fontSize: '0.75rem',
                        background: 'linear-gradient(135deg, rgba(0, 242, 254, 0.15), rgba(121, 40, 202, 0.25))',
                        border: '1px solid rgba(0, 242, 254, 0.5)',
                        color: '#00f2fe',
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px'
                      }}
                      disabled={isAnalyzingAI || isOptimizing}
                      title="Analizar obra con IA y autocompletar formulario"
                    >
                      {isAnalyzingAI ? <Loader2 size={13} className="spin-slow" /> : <Sparkles size={13} />}
                      <span>{isAnalyzingAI ? '✨ Analizando con IA…' : (title ? '✨ Regenerar con IA' : '✨ Autocompletar con IA')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="btn-secondary"
                      style={{ padding: '4px 10px', fontSize: '0.75rem' }}
                      disabled={isOptimizing || isUploading || isAnalyzingAI}
                    >
                      {isOptimizing ? 'Optimizando…' : isUploading ? 'Subiendo…' : 'Cambiar Imagen'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setImageUrl('');
                        setThumbUrl('');
                        set_base64Full('');
                        setImageMeta(null);
                        setAiHint('');
                        setAiMeta(null);
                      }}
                      style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: '0.75rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                    >
                      <Trash2 size={13} />
                      <span>Quitar</span>
                    </button>
                  </div>

                  {/* Pista opcional para evitar alucinaciones en portadas sin texto o lanzamientos nuevos */}
                  <div style={{ marginTop: '10px' }}>
                    <label
                      htmlFor="poster-ai-hint"
                      style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '4px' }}
                    >
                      Pista / Contexto para la IA (Opcional — útil en portadas sin texto o álbumes recientes):
                    </label>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        id="poster-ai-hint"
                        ref={aiHintInputRef}
                        name="aiHint"
                        type="text"
                        maxLength={200}
                        placeholder="Ej. Álvaro Díaz - Omakase, Olivia Rodrigo, Porsche 911 GT3..."
                        value={aiHint}
                        onChange={e => setAiHint(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (!isAnalyzingAI && !isOptimizing) {
                              handleAnalyzeWithAI(_base64Full || imageUrl, { hint: aiHint });
                            }
                          }
                        }}
                        style={{
                          flex: '1 1 240px',
                          padding: '7px 11px',
                          background: '#0a0e18',
                          border: aiMeta?.confidence === 'low' ? '1px solid rgba(245, 158, 11, 0.7)' : '1px solid var(--border-subtle)',
                          borderRadius: '8px',
                          color: '#fff',
                          fontSize: '0.8rem',
                          outline: 'none'
                        }}
                      />
                    </div>
                  </div>

                  {/* Indicador de confianza / verificación de IA */}
                  {aiMeta?.confidence === 'low' && (
                    <div
                      role="status"
                      style={{
                        marginTop: '10px',
                        padding: '9px 12px',
                        borderRadius: '8px',
                        background: 'rgba(245, 158, 11, 0.12)',
                        border: '1px solid rgba(245, 158, 11, 0.45)',
                        color: '#fde68a',
                        fontSize: '0.76rem',
                        lineHeight: 1.45,
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '8px'
                      }}
                    >
                      <AlertCircle size={15} color="#f59e0b" style={{ flexShrink: 0, marginTop: '2px' }} />
                      <div>
                        <strong style={{ color: '#fbbf24' }}>Baja confianza en la identificación automática:</strong>{' '}
                        {aiMeta.uncertaintyNote || 'La imagen no contiene texto suficiente para confirmar la obra exacta. Escribe el artista, álbum o película en el campo de pista y pulsa «Regenerar con IA».'}
                      </div>
                    </div>
                  )}
                  {aiMeta && aiMeta.confidence !== 'low' && (
                    <div
                      role="status"
                      style={{
                        marginTop: '8px',
                        fontSize: '0.72rem',
                        color: aiMeta.confidence === 'high' ? '#34d399' : '#93c5fd',
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        flexWrap: 'wrap'
                      }}
                    >
                      <span>
                        {aiMeta.confidence === 'high' ? '✓ Identificación IA verificada' : 'ℹ Identificación IA con confianza media'}
                      </span>
                      {aiMeta.groundedWithSearch && (
                        <span style={{ color: '#00f2fe', opacity: 0.9 }}>• Verificado con Google Search</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div
                onClick={() => !isOptimizing && !isUploading && fileInputRef.current?.click()}
                style={{
                  border: '2px dashed rgba(0, 242, 254, 0.35)',
                  borderRadius: '12px',
                  padding: '30px 20px',
                  textAlign: 'center',
                  cursor: (isOptimizing || isUploading) ? 'wait' : 'pointer',
                  background: 'rgba(255, 255, 255, 0.02)',
                  transition: 'all 0.2s ease'
                }}
              >
                <Upload size={32} color="var(--accent-cyan)" style={{ marginBottom: '10px' }} />
                <div style={{ fontSize: '0.9rem', fontWeight: 800, color: '#fff', marginBottom: '4px' }}>
                  {isOptimizing ? 'Optimizando imagen…'
                    : isUploading ? 'Subiendo al servidor VPS…'
                    : 'Haz clic para seleccionar la imagen'}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  Formatos soportados: JPG, PNG, WEBP • Se procesa a 1400px Full HD y miniatura 480px automáticamente
                </div>
              </div>
            )}
          </div>

          {/* 2. Title & Subtitle */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '16px', marginBottom: '18px' }}>
            <div>
              <label htmlFor="poster-title" style={{ display: 'flex', alignItems: 'center', fontSize: '0.8rem', fontWeight: 800, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                <span>2. Título de la Obra *</span>
                {isAnalyzingAI && (
                  <span style={{ color: '#00f2fe', fontSize: '0.72rem', marginLeft: '8px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <Sparkles size={11} /> Redactando con IA…
                  </span>
                )}
              </label>
              <input
                id="poster-title"
                name="title"
                type="text"
                required
                placeholder="Ej. Porsche 911 GT3 RS Blueprint"
                value={title}
                onChange={e => setTitle(e.target.value)}
                style={{ width: '100%', padding: '10px 14px', background: '#0a0e18', border: '1px solid var(--border-subtle)', borderRadius: '8px', color: '#fff', fontSize: '0.92rem', outline: 'none' }}
              />
            </div>
            <div>
              <label htmlFor="poster-subtitle" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                3. Subtítulo / Descripción Corta
              </label>
              <input
                id="poster-subtitle"
                name="subtitle"
                type="text"
                placeholder="Ej. Edición Técnica de Colección MotorSport"
                value={subtitle}
                onChange={e => setSubtitle(e.target.value)}
                style={{ width: '100%', padding: '10px 14px', background: '#0a0e18', border: '1px solid var(--border-subtle)', borderRadius: '8px', color: '#fff', fontSize: '0.92rem', outline: 'none' }}
              />
            </div>
          </div>

          {/* 4. Category & Franchise */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '16px', marginBottom: '18px' }}>
            <div>
              <label htmlFor="poster-category" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                4. Categoría Principal *
              </label>
              <select
                id="poster-category"
                name="category"
                value={category}
                onChange={e => setCategory(e.target.value)}
                required
                style={{ width: '100%', padding: '10px 14px', background: '#0a0e18', border: '1px solid var(--border-subtle)', borderRadius: '8px', color: '#fff', fontSize: '0.92rem', outline: 'none' }}
              >
                {!category && <option value="" disabled>-- Selecciona una categoría --</option>}
                {activeCategories.map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
                {category && !activeCategories.some(c => c.id === category) && (
                  <option key={category} value={category}>{category.replace(/_/g, ' ')}</option>
                )}
              </select>
            </div>
            <div>
              <label htmlFor="poster-franchise" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                5. Colección o Franquicia (Opcional)
              </label>
              <select
                id="poster-franchise"
                name="franchise"
                value={franchiseId}
                onChange={e => setFranchiseId(e.target.value)}
                style={{ width: '100%', padding: '10px 14px', background: '#0a0e18', border: '1px solid var(--border-subtle)', borderRadius: '8px', color: '#fff', fontSize: '0.92rem', outline: 'none' }}
              >
                <option value="">Ninguna / Obra Independiente</option>
                {franchises.map(f => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* 6. Description */}
          <div style={{ marginBottom: '18px' }}>
            <label htmlFor="poster-description" style={{ display: 'flex', alignItems: 'center', fontSize: '0.8rem', fontWeight: 800, color: 'var(--text-secondary)', marginBottom: '6px' }}>
              <span>6. Descripción Detallada de la Obra (Opcional)</span>
              {isAnalyzingAI && (
                <span style={{ color: '#00f2fe', fontSize: '0.72rem', marginLeft: '8px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Sparkles size={11} /> Redactando párrafo con IA…
                </span>
              )}
            </label>
            <textarea
              id="poster-description"
              name="description"
              rows={3}
              placeholder="Describe el contexto histórico o cultural, composición artística, atmósfera y espacios ideales donde luce..."
              value={description}
              onChange={e => setDescription(e.target.value)}
              style={{
                width: '100%',
                padding: '10px 14px',
                background: '#0a0e18',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px',
                color: '#fff',
                fontSize: '0.92rem',
                outline: 'none',
                resize: 'vertical',
                boxSizing: 'border-box',
                fontFamily: 'inherit'
              }}
            />
          </div>

          {/* 7. Sizes Matrix */}
          <div style={{ marginBottom: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
              <label style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--accent-cyan)', textTransform: 'uppercase' }}>
                7. Tamaños Disponibles ({selectedSizeIds.length} seleccionados):
              </label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button type="button" onClick={() => setSelectedSizeIds(['MINI', 'PEQUENO', 'MEDIANO', 'GRANDE', 'GIGANTE'])}
                  style={{ padding: '6px 14px', borderRadius: '8px', background: selectedSizeIds.length === 5 && !selectedSizeIds.includes('PORTADA_ALBUM') ? 'rgba(0, 242, 254, 0.2)' : 'rgba(255, 255, 255, 0.05)', border: selectedSizeIds.length === 5 && !selectedSizeIds.includes('PORTADA_ALBUM') ? '1px solid var(--accent-cyan)' : '1px solid var(--border-subtle)', color: selectedSizeIds.length === 5 && !selectedSizeIds.includes('PORTADA_ALBUM') ? 'var(--accent-cyan)' : 'var(--text-secondary)', fontSize: '0.76rem', fontWeight: 800, cursor: 'pointer' }}>
                  ✓ Marcar los 5 Tamaños Estándar
                </button>
                <button type="button" onClick={() => setSelectedSizeIds(['PORTADA_ALBUM'])}
                  style={{ padding: '6px 14px', borderRadius: '8px', background: selectedSizeIds.length === 1 && selectedSizeIds.includes('PORTADA_ALBUM') ? 'rgba(0, 242, 254, 0.2)' : 'rgba(255, 255, 255, 0.05)', border: selectedSizeIds.length === 1 && selectedSizeIds.includes('PORTADA_ALBUM') ? '1px solid var(--accent-cyan)' : '1px solid var(--border-subtle)', color: selectedSizeIds.length === 1 && selectedSizeIds.includes('PORTADA_ALBUM') ? 'var(--accent-cyan)' : 'var(--text-secondary)', fontSize: '0.76rem', fontWeight: 800, cursor: 'pointer' }}>
                  🎵 Solo Portada (30 x 30 cm)
                </button>
              </div>
            </div>

            {/* Standard sizes */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', marginBottom: '16px' }}>
              {OFFICIAL_SIZES.filter(s => s.id !== 'PORTADA_ALBUM').map(s => {
                const isChecked = selectedSizeIds.includes(s.id);
                return (
                  <div
                    key={s.id}
                    role="checkbox"
                    aria-checked={isChecked}
                    tabIndex={0}
                    aria-label={`Tamaño ${s.name} ${s.dimensions} - Precio Q${s.price.toFixed(0)}`}
                    onClick={() => toggleSizeId(s.id)}
                    onKeyDown={(e) => {
                      if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        toggleSizeId(s.id);
                      }
                    }}
                    style={{
                      padding: '12px 14px',
                      borderRadius: '10px',
                      background: isChecked ? 'rgba(0, 242, 254, 0.12)' : 'rgba(255, 255, 255, 0.02)',
                      border: isChecked ? '1px solid var(--accent-cyan)' : '1px solid var(--border-subtle)',
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '0.84rem',
                      transition: 'all 0.15s ease',
                      outline: 'none'
                    }}
                  >
                    <span style={{ color: isChecked ? '#fff' : 'var(--text-muted)', fontWeight: isChecked ? 700 : 400 }}>
                      {isChecked ? '☑ ' : '☐ '} {s.name} ({s.dimensions})
                    </span>
                    <span style={{ color: isChecked ? '#00f2fe' : 'var(--text-muted)', fontWeight: 800 }}>
                      Q{s.price.toFixed(0)}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Album cover size */}
            <div style={{ marginTop: '12px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span>🎵</span>
                <span>Formato Cuadrado (Exclusivo para Portadas de Álbum / Vinilos Musicales):</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 300px))', gap: '10px' }}>
                {OFFICIAL_SIZES.filter(s => s.id === 'PORTADA_ALBUM').map(s => {
                  const isChecked = selectedSizeIds.includes(s.id);
                  return (
                    <div
                      key={s.id}
                      role="checkbox"
                      aria-checked={isChecked}
                      tabIndex={0}
                      aria-label={`Tamaño ${s.name} ${s.dimensions} - Precio Q${s.price.toFixed(0)}`}
                      onClick={() => toggleSizeId(s.id)}
                      onKeyDown={(e) => {
                        if (e.key === ' ' || e.key === 'Enter') {
                          e.preventDefault();
                          toggleSizeId(s.id);
                        }
                      }}
                      style={{
                        padding: '12px 14px',
                        borderRadius: '10px',
                        background: isChecked ? 'rgba(0, 242, 254, 0.12)' : 'rgba(255, 255, 255, 0.02)',
                        border: isChecked ? '1px solid var(--accent-cyan)' : '1px solid var(--border-subtle)',
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        fontSize: '0.84rem',
                        transition: 'all 0.15s ease',
                        outline: 'none'
                      }}
                    >
                      <span style={{ color: isChecked ? '#fff' : 'var(--text-muted)', fontWeight: isChecked ? 700 : 400, whiteSpace: 'nowrap' }}>
                        {isChecked ? '☑ ' : '☐ '} {s.name} ({s.dimensions})
                      </span>
                      <span style={{ color: isChecked ? '#00f2fe' : 'var(--text-muted)', fontWeight: 800 }}>
                        Q{s.price.toFixed(0)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 8. Palabra Clave de Taller / Identificador Rápido */}
          <div style={{ marginBottom: '18px' }}>
            <label htmlFor="poster-tags" style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: 'var(--text-secondary)', marginBottom: '6px' }}>
              8. Palabra Clave de Taller / Identificador Rápido (Opcional)
            </label>
            <input
              id="poster-tags"
              name="tags"
              type="text"
              placeholder="Ej. brincolín, casco amarillo, portada lluvia (dejar vacío si no requiere apodo)"
              value={tagsInput}
              onChange={e => setTagsInput(e.target.value)}
              style={{ width: '100%', padding: '10px 14px', background: '#0a0e18', border: '1px solid var(--border-subtle)', borderRadius: '8px', color: '#fff', fontSize: '0.92rem', outline: 'none' }}
            />
          </div>

          {/* 9. Featured toggle */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', background: 'rgba(255, 255, 255, 0.03)', padding: '12px 16px', borderRadius: '8px', marginBottom: '24px' }}>
            <input
              type="checkbox"
              id="featuredCheck"
              checked={isFeatured}
              onChange={e => setIsFeatured(e.target.checked)}
              style={{ width: '18px', height: '18px', accentColor: '#00f2fe', cursor: 'pointer' }}
            />
            <label htmlFor="featuredCheck" style={{ fontSize: '0.88rem', fontWeight: 700, color: '#fff', cursor: 'pointer' }}>
              ⭐ Marcar como Destacado (Aparecerá en Best Sellers del Inicio)
            </label>
          </div>

          {/* Submit / Cancel */}
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="submit"
              className="btn-cyan"
              disabled={isSaving || isUploading || isOptimizing}
              style={{ flex: '1 1 200px', justifyContent: 'center', padding: '14px', opacity: (isSaving || isUploading) ? 0.7 : 1, cursor: (isSaving || isUploading) ? 'wait' : 'pointer' }}
            >
              <Check size={18} />
              <span>
                {isSaving   ? 'Guardando en PostgreSQL…'
                  : isUploading ? 'Subiendo imagen…'
                  : isEditMode  ? 'Guardar Cambios'
                  : 'Publicar en el Catálogo'}
              </span>
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="btn-secondary"
              style={{ flex: '1 1 120px', justifyContent: 'center', padding: '14px' }}
            >
              <span>Volver</span>
            </button>
          </div>

        </form>
      </div>
    </div>
  );
}

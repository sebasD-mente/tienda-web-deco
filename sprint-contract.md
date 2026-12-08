# Sprint Contract (Contrato de Ejecución de Tarea)

Este documento materializa la **Observabilidad de Proceso (Antes de Codificar)** en **Deco Vintage Guate (`deco-vintage-web`)**.

---

## Estado Actual del Contrato (`WIP = 0` — `feat-007` Completada y Certificada `100/100`)
- **Tarea activa (`in-progress`):** Ninguna (`WIP = 0`).
- **Última tarea cerrada (`done`):** `feat-007` (*Blindaje anti-alucinación del motor de visión IA: Gemini 4 Hydrogen, Google Search Grounding, calibración de confianza y pista contextual Admin*).
- **Siguiente tarea secuencial:** Todas las tareas del backlog (`feat-001`..`feat-007`) están en `"status": "done"`.

## Alcance Incluido para `feat-007` (`Fair game` en `in-progress`)
1. **`services/posterVisionService.js`**:
   - Actualizar `VISION_CANDIDATE_MODELS` priorizando `gemini-4-hydrogen` (con `useSearch: true`, `thinkingLevel: 'MEDIUM'`, timeout realista `25000ms`), failover a `gemini-3.8-flash` (`useSearch: true`, `thinkingLevel: 'MEDIUM'`, `22000ms`) y `gemini-3.6-flash` (`useSearch: false`, `thinkingLevel: 'LOW'`, `18000ms`).
   - Implementar fallback resiliente de herramienta: si `tools: [{ googleSearch: {} }]` es rechazado por el endpoint/tier, reintentar inmediatamente en el mismo modelo sin `googleSearch` antes de degradar al siguiente candidato.
   - Incorporar `extractSafeFilenameHint(fileName)` (ignorando hashes CDN como `0x1900-000000-80-0-0 (1).jpg`, UUIDs, `IMG_*`, `WhatsApp Image*`, `Screenshot*`, etc.) y `parseVisionJsonPayload(rawText)` robusto frente a bloques markdown JSON.
   - Incorporar parámetro opcional `hint` (pista explícita del administrador) y fecha actual dinámica en el prompt para buscar y verificar lanzamientos recientes (2025/2026+) vía Google Search.
   - Endurecer el prompt con protocolo anti-alucinación estricto: prohibido adivinar artistas, bandas, álbumes, películas o años cuando la imagen carece de texto legible o no es verificable; devolver `confidence` (`'high' | 'medium' | 'low'`), `uncertaintyNote` y `groundedWithSearch`.
   - Mantener intactos los candados coercitivos: `stripProhibitedTerms`, `stripCliches`, homologación de categoría/franquicia contra PostgreSQL y **CERO emisión de `tags` o `sizes`**.
2. **`routes/catalogRoutes.js` y `src/utils/apiClient.js`**:
   - Aceptar y reenviar de forma retrocompatible `hint` (máx. 200 caracteres) y `fileName` (máx. 160 caracteres) en `POST /api/catalog/analyze-poster-image` y `apiAnalyzePosterImage`.
3. **`src/components/admin/AdminCreatePosterTab.jsx`**:
   - Añadir campo accesible (`<label htmlFor>`) opcional **Pista / Contexto para la IA** dentro del bloque de imagen/IA, enviando `hint` al pulsar **✨ Regenerar con IA** (o `Enter` en el campo) y `fileName` al subir imagen (sin reenviar nunca alucinaciones previas del campo `title`).
   - Mostrar aviso visual accesible (`role="status"`) cuando `analysis.confidence === 'low'` con `uncertaintyNote` invitando a proporcionar una pista rápida, y badge discreto cuando el análisis fue verificado con alta confianza / búsqueda web.
4. **`scripts/verify-gemini-models.js`, `tests/posterVisionService.test.js` y `tests/frontend-contracts.test.js`**:
   - Mantener `OFFICIAL_GEMINI_MODELS` sincronizado con la serie Gemini 4 (`gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-4-argon`).
   - Ampliar pruebas unitarias y de contratos React cubriendo el nuevo comportamiento anti-alucinación, `extractSafeFilenameHint`, `parseVisionJsonPayload`, `confidence`/`uncertaintyNote`/`groundedWithSearch` y UI de pista contextual.

## Exclusiones Explícitas (Qué NO se va a tocar bajo ninguna circunstancia)
- Prohibido autogenerar con IA el campo `posters.tags` o emitir `sizes` / `selectedSizeIds`.
- Prohibido tocar `Dockerfile`, `entrypoint.sh`, migraciones Prisma, `services/customOrderService.js` o `services/jarvisService.js`.
- Prohibido leer/editar `.env` o `.env.local` o exponer claves API en logs o respuestas HTTP.
- Prohibido debilitar pruebas, validadores o escáneres de seguridad existentes.

## Estándares de Verificación ("Hecho" significa exactamente esto)
1. Todos los `required_files` existen físicamente en disco con tamaño `> 0`.
2. `node --test tests/posterVisionService.test.js tests/frontend-contracts.test.js`, `bash ./init.sh`, `node scripts/validate-harness.mjs --min-score 100` y `npm run harness:check` devuelven código `0` (`Overall: 100/100`, todas las pruebas en `PASS` y `vite build` limpio).
3. Verificación empírica sobre la portada real de Álvaro Díaz (*OMAKASE*) confirmando cero alucinación sin pista (`confidence: 'low'`) e identificación exacta con pista (`Álvaro Díaz` / `OMAKASE` / 2026).

# Sprint Contract (Contrato de Ejecución de Tarea)

Este documento materializa la **Observabilidad de Proceso (Antes de Codificar)** en **Deco Vintage Guate (`deco-vintage-web`)**.

---

## Estado Actual del Contrato (`WIP = 0` — `feat-006` Completada y Certificada `100/100`)
- **Tarea activa (`in-progress`):** Ninguna (`WIP = 0`).
- **Última tarea cerrada (`done`):** `feat-006` (*Webhook Push S2S en tiempo real al eliminar o cambiar estado de pedidos (`web_order.deleted` y `web_order.status_updated`)*).
- **Siguiente tarea secuencial:** Todas las tareas del backlog (`feat-001`..`feat-006`) están en `"status": "done"`.

## Alcance Incluido para `feat-006` (`Fair game` al pasar a `in-progress`)
1. **`services/customOrderService.js`**:
   - Implementar y exportar `notifySalesModuleOrderDeleted(deletedOrder, options = {})`:
     - Envía `POST ${baseUrl}/api/webhooks/web-orders` con `Content-Type: application/json`, `x-webhook-secret: <WEB_ORDERS_WEBHOOK_SECRET || CATALOG_WEBHOOK_SECRET>` y `AbortController` de `5000ms` (`timer.unref()`).
     - Body JSON: `{ event: 'web_order.deleted', orderNumber: '<orderNumber limpio sin #>', externalOrderId: '<uuid>' }`.
     - Comportamiento *fail-open* no bloqueante (nunca lanza excepción si falta secreto, hay error HTTP o cae la red).
   - Implementar y exportar `notifySalesModuleOrderStatusUpdated(updatedOrder, options = {})`:
     - Mismo transporte S2S con `AbortController` (`5000ms`) y cabecera `x-webhook-secret`.
     - Body JSON: `{ event: 'web_order.status_updated', orderNumber: '<orderNumber limpio sin #>', status: '<STATUS>' }`.
   - En `deleteCustomOrder(id)`:
     - Si la orden no existe (`findUnique` devuelve `null`), retornar `null` sin emitir webhook.
     - Justo después de `const deletedOrder = await activeOrderDb.customOrder.delete({ where: { id } })`, disparar asíncronamente en segundo plano `Promise.resolve().then(() => notifySalesModuleOrderDeleted(deletedOrder || order)).catch(...)` y retornar `deletedOrder`.
   - En `updateCustomOrderStatus(id, status)`:
     - Justo después de `const updatedOrder = await activeOrderDb.customOrder.update({ where: { id }, data: { status } })`, disparar asíncronamente en segundo plano `Promise.resolve().then(() => notifySalesModuleOrderStatusUpdated(updatedOrder)).catch(...)` y retornar `updatedOrder`.
   - **CANDADO ANTI-BUCLE S2S**: Mantener `updateCustomOrderIntegrationStatus(orderNumber, { status, externalSaleNumber })` (callback entrante `PATCH /api/custom-orders/integration/:orderNumber/status` desde `Modulo_Ventas`) **100% libre de emisión de webhooks** para impedir ecos circulares infinitos.
2. **`tests/web-orders-s2s-integration.test.js`**:
   - Añadir pruebas que certifiquen:
     - `DELETE /api/custom-orders/:id` (y `deleteCustomOrder(id)`) emite `event: 'web_order.deleted'` con `orderNumber` limpio y `externalOrderId`, responde `404` sin emitir webhook si no existe, y responde `200 OK` sin romperse si `Modulo_Ventas` da timeout o error de red (*fail-open*).
     - `PATCH /api/custom-orders/:id/status` (y `updateCustomOrderStatus(id, 'CANCELADO')`) emite `event: 'web_order.status_updated'` con `orderNumber` y `status: 'CANCELADO'` sin bloquear al Admin ante caída de red, mientras que `PATCH /api/custom-orders/integration/:orderNumber/status` (`updateCustomOrderIntegrationStatus`) **no** emite ningún webhook (`capturedWebhooks.length === 0`).
     - `GET /api/custom-orders/integration/inbox?status=ALL&limit=200` devuelve todas las órdenes vigentes de cualquier estado y excluye las órdenes eliminadas.

## Exclusiones Explícitas (Qué NO se va a tocar bajo ninguna circunstancia)
- Prohibido re-emitir webhooks desde `updateCustomOrderIntegrationStatus` (`PATCH /api/custom-orders/integration/:orderNumber/status`).
- Prohibido conectar bases de datos cruzadas o leer/editar `.env` / `.env.local`.
- Prohibido tocar `Dockerfile`, `entrypoint.sh`, migraciones históricas o debilitar validadores/tests.
- Prohibido autogenerar `posters.tags` o reutilizar instancias Checker previas vía `send_message` (`one-shot`).

## Estándares de Verificación ("Hecho" significa exactamente esto)
1. Todos los `required_files` existen físicamente en disco con tamaño `> 0`.
2. `node --test tests/web-orders-s2s-integration.test.js`, `bash ./init.sh`, `node scripts/validate-harness.mjs --min-score 100` y `npm run harness:check` devuelven código `0` (`Overall: 100/100`, todas las suites de pruebas en `PASS` y `vite build` limpio).

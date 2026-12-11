# Plan — Spec 018

- **purchase** (relación de consumo): dominio `complaint.ts` (validación, tipo, plazo de 15 días hábiles, formato del
  número), casos de uso `file-complaint` y `list-complaints`, tabla `purchase.complaints` y contador
  `purchase.complaint_counters (year, last)` con `UPDATE … RETURNING` dentro de la transacción (correlativo sin huecos,
  serializado por la fila del año), disparador de solo anexar, evento `complaint.filed` por el outbox, límite por IP
  con el `RateLimiter` existente. Rutas: `POST /complaints` (pública), `GET /director/complaints`. `openapi.yaml` y su
  prueba de contrato.
- **notification-worker**: `complaint.filed` en `purchase:events` → correo «Copia de tu reclamo N.° …» al consumidor
  (destinatario por correo, no por usuario), deduplicado por número.
- **web**: `src/lib/legal.ts` con los marcadores; páginas `/terminos`, `/privacidad`, `/libro-de-reclamaciones`
  (formulario y hoja de confirmación), `/direccion/reclamaciones`; enlaces en el pie y en el checkout; fake gateway;
  e2e `legales.spec.ts` con axe.
- Pruebas primero en cada servicio. Sin cambios de infraestructura (el gateway ya expone `/api/purchase`).

# notification-worker

Correos en español (RF-20): verificación de cuenta, recuperación de contraseña, compra confirmada, certificado emitido,
decisión de la Dirección sobre un curso y aviso de cierre próximo del acceso gratuito (3 días). Diseño en
[`specs/007-notificaciones/`](../../specs/007-notificaciones/). Servicio sin estado; solo expone `GET /health`.

## Flujo

1. Un consumidor con grupo `notification-worker` lee `notifications:email` (auth), `purchase:events`,
   `certificate:events` y `catalog:events`.
2. `planMessage` (puro) convierte el evento en una notificación con **clave de deduplicación de negocio**
   (`payment:{id}`, `certificate:{código}`, …), registra vencimientos de inscripciones gratuitas o lo ignora.
3. `SendNotificationUseCase` reclama la clave en `notification.sent` (un solo envío aunque lleguen duplicados o
   varias instancias), resuelve el correo por la API interna de `auth` (`/internal/users/{id}/contact`) y el título
   del curso por el catálogo, renderiza la plantilla (texto + HTML escapado) y envía por SMTP.
4. Un fallo no se confirma: el mensaje se reclama y reintenta; tras `MAX_ATTEMPTS` (5) pasa a `notifications:dead`
   **sin enlaces, tokens ni correos** y se confirma.
5. Cada hora un trabajo avisa a quienes tienen una inscripción gratuita que vence en ≤ 3 días (`SKIP LOCKED`).

## Desarrollo

`pnpm infra:up` levanta **Mailpit**: SMTP en `localhost:1025` y bandeja en <http://localhost:8025> (no envía correo real).
Para un SMTP real define `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` y `MAIL_FROM` en tu `.env` local.

## Pruebas

```bash
pnpm --filter @eis/notification-worker test              # unitarias (domain y application ≥ 70 %)
pnpm --filter @eis/notification-worker test:coverage
pnpm --filter @eis/notification-worker test:integration  # Testcontainers: PostgreSQL, Redis y Mailpit (SMTP real)
```

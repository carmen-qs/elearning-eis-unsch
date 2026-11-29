# Claves de Redis y eventos de purchase

| Clave                       | Tipo     | TTL                               | Uso                            |
| --------------------------- | -------- | --------------------------------- | ------------------------------ |
| `purchase:idem:{uid}:{key}` | JSON     | 24 h (60 s mientras `processing`) | idempotencia (`SET NX`)        |
| `purchase:rl:{uid}`         | contador | 10 min                            | límite de tasa de compras      |
| `purchase:course:{slug}`    | JSON     | 30 s                              | copia del detalle del catálogo |

## Stream `purchase:events` (`XADD ... MAXLEN ~ 10000`)

Campos: `type`, `occurredAt` (ISO), `requestId`, `payload` (JSON). Entrega al-menos-una-vez.

- **`enrollment.created`**: `{ enrollmentId, userId, courseId, courseSlug, type: PAID|FREE, expiresAt|null, enrolledAt }`
- **`enrollment.expired`**: `{ enrollmentId, userId, courseId, courseSlug, expiredAt }`
- **`payment.confirmed`**: `{ paymentId, userId, courseId, courseSlug, amountCents, currency, couponCode|null, paidAt }` (para notificaciones, spec 007)

Consumidores idempotentes por `enrollmentId` / `paymentId`. Catálogo: grupo `catalog`.

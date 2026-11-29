# purchase

Compra de cursos de pago (tarjeta o Yape), inscripción gratuita con ventana de acceso, cupones de la
Dirección e historial de compras. Diseño en
[`specs/003-compra-inscripcion/`](../../specs/003-compra-inscripcion/) y contrato en
[`openapi.yaml`](openapi.yaml). Servicio sin estado: PostgreSQL (esquema `purchase`, por PgBouncer) y
Redis (idempotencia, límite de tasa, copia de cursos y el stream `purchase:events`).

## Un intento nunca cobra dos veces (ADR-017)

1. `Idempotency-Key` reservada en Redis con `SET NX` (24 h) y huella de la solicitud.
2. Índices únicos: `(user_id, idempotency_key)` y un solo pago `PENDING` por (usuario, curso), más un
   candado de asesoría por (usuario, curso) que serializa la reserva y la confirmación.
3. El id del pago viaja a la pasarela como referencia; si no se conoce el resultado el pago queda
   `PENDING` y un reconciliador (cada `RECONCILE_INTERVAL_MS`) lo resuelve consultando por esa
   referencia. El webhook nunca decide el estado: solo dispara la misma consulta.

Redis caído ⇒ `503` sin cobrar (falla cerrada).

## Pasarela de pago (puerto `PaymentGateway`)

- `PAYMENT_GATEWAY=fake` (predeterminado): `FakePaymentGateway` en memoria, solo desarrollo y pruebas.
  Tokens: `tok_ok`, `tok_declined`, `tok_timeout` (cobra pero no responde), `tok_unavailable` (falla
  sin cobrar), `tok_pending`. En producción exige `ALLOW_FAKE_GATEWAY=true`.
- `PAYMENT_GATEWAY=culqi`: `CulqiGateway` (modo integración) con `CULQI_SECRET_KEY`,
  `CULQI_API_URL` y `PAYMENT_WEBHOOK_SECRET` en tu `.env` local. **Nunca** se versionan llaves.
  Pendiente de verificar con llaves de integración reales: el filtro por referencia de la búsqueda
  de cargos y la autenticación de los avisos (hoy HMAC-SHA256 en `X-Signature`).

## Eventos (`purchase:events`)

`enrollment.created`, `enrollment.expired` y `payment.confirmed`, publicados por un relé del outbox
(ADR-016). El catálogo los consume con el grupo `catalog` (ver
[`contracts/redis-and-events.md`](../../specs/003-compra-inscripcion/contracts/redis-and-events.md)).

## Variables de entorno

Marcadores en la sección `purchase` de [`.env.example`](../../.env.example): `DATABASE_URL`,
`DIRECT_URL`, `REDIS_URL`, `AUTH_JWKS_URL`, `CATALOG_BASE_URL`, `PAYMENT_GATEWAY`,
`ALLOW_FAKE_GATEWAY`, `CULQI_SECRET_KEY`, `CULQI_API_URL`, `PAYMENT_WEBHOOK_SECRET`,
`PURCHASE_RATE_LIMIT` (10 intentos por usuario cada 10 min), `RECONCILE_INTERVAL_MS` (30 000).

## Pruebas

```bash
pnpm --filter @eis/purchase test               # unitarias (domain y application ≥ 70 %)
pnpm --filter @eis/purchase test:coverage
pnpm --filter @eis/purchase test:integration   # Testcontainers: PostgreSQL y Redis reales
k6 run -e BASE_URL=http://localhost:8080/api/purchase tests/load/purchase.js
```

# Quickstart: purchase

Prerrequisitos: `pnpm infra:up`, `.env` con claves JWT de desarrollo, `pnpm install`.

1. Migrar: `pnpm --filter @eis/purchase prisma:migrate`.
2. Arrancar auth, catalog y purchase (`pnpm dev`) con `PAYMENT_GATEWAY=fake`.
3. Compra feliz: iniciar sesión como estudiante verificado, `POST /api/purchase/purchases` con
   `Idempotency-Key: <uuid>` y `paymentToken: tok_ok` → 201; repetir la misma petición → 200 con
   `Idempotent-Replayed: true` y un solo pago en `purchase.payments`.
4. Rechazo: `paymentToken: tok_declined` → 402, sin inscripción.
5. Pendiente: `tok_timeout` → 202; tras ≤ 90 s el reconciliador lo deja `PAID`.
6. Gratuito: `POST /api/purchase/enrollments/free` con un curso gratuito con ventana abierta → 201.
7. Cupones: Dirección crea `POST /coupons`; cotizar y comprar con `couponCode`.
8. Eventos: `redis-cli XRANGE purchase:events - +` muestra `enrollment.created`.
9. Pruebas: `pnpm --filter @eis/purchase test` y `test:integration`; carga: `k6 run tests/load/purchase.js`.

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
- `PAYMENT_GATEWAY=culqi`: `CulqiGateway` con las llaves en tu `.env` local (**nunca** se versionan):
  `CULQI_PUBLIC_KEY` (`pk_…`, la usa el navegador) y `CULQI_SECRET_KEY` (`sk_…`, solo el servidor), del
  mismo entorno (`test` o `live`); `CULQI_API_URL` ya trae `https://api.culqi.com/v2`. Si faltan o no
  tienen el prefijo correcto el servicio no arranca (el mensaje nombra la variable, nunca su valor), y una
  llave `live` solo se acepta con `NODE_ENV=production`. Las pruebas automáticas y CI usan `fake`.

### Cómo funciona el pago con Culqi (ADR-020)

1. La web carga `https://js.culqi.com/checkout-js` (Checkout Custom, tarjeta y Yape) con la **llave
   pública** (`GET /purchases/config`); la tarjeta nunca pasa por nuestros servidores, solo el id del
   token (`tkn_…`/`ype_…`).
2. `POST /purchases` crea el cargo (`POST /v2/charges`, monto en céntimos fijado por el servidor, el id del
   pago en `metadata.payment_id`). **Culqi no tiene idempotencia**: la garantizamos nosotros (Redis +
   índices únicos + hash del token de un solo uso) y **nunca reintentamos** un cargo.
3. Respuestas: `201` pagado; `200` con `action_code: REVIEW` ⇒ 3DS (`202` con `action`, la web completa
   Culqi3DS y llama a `POST /purchases/{id}/3ds`); errores 4xx ⇒ `402` con mensaje en español.
4. **El webhook no está firmado**: `POST /webhooks/payment` solo toma el id del cargo del aviso y
   re-consulta `GET /v2/charges/{id}` con la llave secreta; únicamente esa respuesta cambia el pago, y
   cada `event.id` se procesa una sola vez.
5. **Basic Auth opcional del webhook** (spec 013): si se definen `CULQI_WEBHOOK_USER` y
   `CULQI_WEBHOOK_PASSWORD`, el aviso debe traer `Authorization: Basic …`; si falta o no coincide, responde
   `401` (con `WWW-Authenticate: Basic realm="culqi-webhook"`) **antes de leer el cuerpo y sin consultar a
   Culqi**. La comparación es en tiempo constante y nunca se registran la cabecera ni las credenciales. Con
   las dos vacías no se exige (como antes); con solo una definida, el servicio no arranca. Es una capa extra:
   la re-consulta a Culqi sigue siendo la que decide el pago.

### Configurar el Basic Auth en el CulqiPanel

1. Genera un usuario (sin «:») y una contraseña larga, distintos para Integración y Producción.
2. Guárdalos como `CULQI_WEBHOOK_USER` y `CULQI_WEBHOOK_PASSWORD` (en `.env` local; en AWS los carga
   `infra/aws/scripts/elearning.sh secretos` en SSM). Nunca en el repositorio.
3. En el CulqiPanel → **Desarrollo → Webhooks**, edita el webhook y completa **Usuario** y **Contraseña** con
   esos mismos valores. URL del demo: `https://elearning.kawsayyuyay.site/api/purchase/webhooks/payment`.
4. Reinicia `purchase` y verifica: un aviso de prueba del panel responde 200; un `curl` sin credenciales
   responde 401.

### Probar en local con Culqi (modo integración)

```bash
# .env: PAYMENT_GATEWAY=culqi, CULQI_PUBLIC_KEY=pk_test_…, CULQI_SECRET_KEY=sk_test_…
.local-evidencias/dc.sh up -d --build purchase web     # o pnpm infra:apps:up
cloudflared tunnel --url http://localhost:8080          # túnel temporal (quick tunnel)
```

El túnel imprime `https://<nombre-aleatorio>.trycloudflare.com`. En el CulqiPanel (entorno de
**Integración**) → **Desarrollo → Webhooks → Añadir**, registra
`https://<nombre-aleatorio>.trycloudflare.com/api/purchase/webhooks/payment` para los eventos de cargo
(`charge.creation.succeeded`, `charge.creation.failed`, …). La URL cambia cada vez que reinicias el túnel.
Tarjetas de prueba: https://docs.culqi.com/es/documentacion/pagos-online/tarjetas-de-prueba (Yape de
prueba: celular `900 000 001`, código de 6 dígitos cualquiera; 3DS: correo `review@culqi.com`).
Los cargos de prueba se ven en el CulqiPanel (entorno de Integración) → **Pagos / Cargos**.

### Pasar a producción

Solo se cambian **llaves y webhook**; no hay cambios de código.

1. En el CulqiPanel de **Producción** obtén `pk_live_…` y `sk_live_…` (Desarrollo → API Keys).
2. Guárdalas en el gestor de secretos del despliegue (no en el repositorio):
   `CULQI_PUBLIC_KEY`, `CULQI_SECRET_KEY`, `PAYMENT_GATEWAY=culqi` y `NODE_ENV=production`
   (sin `ALLOW_FAKE_GATEWAY`).
3. Registra en el CulqiPanel de Producción el webhook con el dominio real:
   `https://<tu-dominio>/api/purchase/webhooks/payment`.
4. Haz una compra real de monto mínimo y comprueba el cargo, la matrícula y que el aviso llegó.
5. Renueva las llaves de integración que se usaron en pruebas si se compartieron.

## Eventos (`purchase:events`)

`enrollment.created`, `enrollment.expired` y `payment.confirmed`, publicados por un relé del outbox
(ADR-016). El catálogo los consume con el grupo `catalog` (ver
[`contracts/redis-and-events.md`](../../specs/003-compra-inscripcion/contracts/redis-and-events.md)).

## Variables de entorno

Marcadores en la sección `purchase` de [`.env.example`](../../.env.example): `DATABASE_URL`,
`DIRECT_URL`, `REDIS_URL`, `AUTH_JWKS_URL`, `CATALOG_BASE_URL`, `PAYMENT_GATEWAY`,
`ALLOW_FAKE_GATEWAY`, `CULQI_PUBLIC_KEY`, `CULQI_SECRET_KEY`, `CULQI_API_URL`,
`PAYMENT_WEBHOOK_SECRET` (solo la pasarela falsa: Culqi no firma sus avisos),
`PURCHASE_RATE_LIMIT` (10 intentos por usuario cada 10 min), `RECONCILE_INTERVAL_MS` (30 000).
`COMPLAINT_RATE_LIMIT` (5 hojas del Libro de Reclamaciones por IP cada 10 min) y `TRUSTED_PROXY_HOPS` (1: el gateway).

### Libro de Reclamaciones (spec 018)

- `POST /complaints` (pública): valida la hoja, le asigna el correlativo del año (`000001-2026`) con
  `purchase.complaint_counters` dentro de la misma transacción y encola `complaint.filed`, que notification-worker
  convierte en la copia por correo. `purchase.complaints` es de solo anexar (disparador).
- `GET /director/complaints`: registro para la Dirección, más reciente primero, con cursor.

## Pruebas

```bash
pnpm --filter @eis/purchase test               # unitarias (domain y application ≥ 70 %)
pnpm --filter @eis/purchase test:coverage
pnpm --filter @eis/purchase test:integration   # Testcontainers: PostgreSQL y Redis reales
k6 run -e BASE_URL=http://localhost:8080/api/purchase tests/load/purchase.js
```

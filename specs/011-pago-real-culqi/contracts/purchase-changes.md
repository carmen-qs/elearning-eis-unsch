# Contrato: cambios en `services/purchase/openapi.yaml`

(El YAML se actualiza primero, en la tarea correspondiente; este documento fija el comportamiento.)

## `GET /purchases/config` — público para estudiantes con sesión
`200` → `{ "gateway": "culqi" | "fake", "publicKey": "pk_test_…" | null }`. La llave pública no es secreta; con `fake` es `null`.

## `POST /purchases` (cambios)
- `paymentToken`: id del token de Culqi (`tkn_…` o `ype_…`) o, con `fake`, `tok_*`.
- `201` pagado · `202` pendiente. Si hay 3DS: `202` con `{ purchase, enrollment: null, action: { type: "three_ds" } }`.
- `402 PAYMENT_REJECTED` con mensaje en español (`details.purchase`).
- `409 PAYMENT_TOKEN_REUSED` — el token ya se usó; se pide volver a ingresar los datos.
- Sin cambios: `Idempotency-Key` obligatoria (idempotencia del lado de la plataforma).

## `POST /purchases/{id}/3ds` (nuevo)
Cuerpo `{ "paymentToken", "email", "parameters3DS": {…}, "deviceId"? }` (el mismo token del pago). Solo el dueño del pago y mientras esté `PENDING` con 3DS requerido. `200` con la vista del pago; `409` si ya no está pendiente.

## `POST /webhooks/payment` (cambios)
Sin firma. Cuerpo de Culqi `{ object:"event", id, type, creation_date, data:"<json string>" }`. Siempre `200 {"received":true}` (también si se ignora o si Culqi no responde al re-consultar). Con la pasarela falsa, una firma `X-Signature` inválida da `401`. El efecto depende solo de la re-consulta a Culqi.

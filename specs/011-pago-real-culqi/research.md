# Research: Pago real con Culqi

Fuente: `docs/culqi-referencia.md` (resumen de la documentación oficial, consultado el 2026-11-30).

## R1. Checkout

- **Decisión**: Checkout Custom (`https://js.culqi.com/checkout-js`, `new CulqiCheckout`), `tarjeta` y `yape` activos, sin `order`.
- **Razón**: el v4 está marcado como obsoleto; sin órdenes solo se muestran tarjetas/Yape, que es lo que se necesita.
- **Alternativas**: Checkout v4 (descartado: obsoleto); formulario propio con la API de tokens (descartado: la tarjeta pasaría por nuestro front y ampliaría el alcance PCI).

## R2. Idempotencia

- **Decisión**: propia: clave en Redis (`SET NX`) + índices únicos + huella única del token + no reintentar cargos de resultado desconocido (ADR-017 ampliado).
- **Razón**: la API de Crear cargo no documenta header de idempotencia; el campo `duplicated` de la respuesta solo informa.
- **Alternativas**: enviar un `Idempotency-Key` igualmente (descartado: sería ignorado y daría falsa seguridad).

## R3. Webhook sin firma

- **Decisión**: no autenticar el aviso; re-consultar `GET /v2/charges/{id}` con la llave secreta y confiar solo en esa respuesta; dedupe por `event.id`.
- **Razón**: la documentación no describe firma ni HMAC. Un aviso falsificado no puede cambiar el estado porque la fuente de verdad es la API.
- **Alternativas**: `GET /v2/events/{id}` (válido, pero un evento también es un puntero; se prefiere el cargo, que contiene el estado actual); secreto en la URL (descartado: quedaría en logs y el panel).

## R4. Recuperar un cargo de resultado desconocido

- **Decisión**: persistir `chr_` cuando se conozca; si no, listar cargos acotados (correo, monto, ventana de fechas) y comparar `metadata.payment_id`.
- **Razón**: no hay filtro por `metadata` documentado.
- **Verificado en sandbox (2026-11-30)**: el listado acepta `amount`, `creation_date_from`, `creation_date_to` y `limit`, y cada cargo trae `metadata.payment_id`.

## R5. 3DS

- **Decisión**: respuesta 200 + `action_code: REVIEW` ⇒ pago `PENDING` + acción para el front; el front completa Culqi3DS
  (`https://3ds.culqi.com`, `initAuthentication(tokenId)`, mensaje `parameters3DS`) y el servidor reenvía **el mismo
  token** con `authentication_3DS` (una sola vez).
- **Fuente**: demo oficial `culqi/culqi-python-demo-checkoutv4-culqi3ds` (`static/js/main.js`,
  `static/js/services/impl/index.js`); no hay demo de Node.js. Los nombres de los campos de `parameters3DS` no se
  interpretan: se reenvían sin cambios.
- **Verificado en sandbox**: `totalAmount` en céntimos funciona; las tarjetas 3DS de la documentación (`4456 5300 0000 1005`/`…1013`, correo `review@culqi.com`) disparan REVIEW y el reenvío con el mismo token aprueba.

## R6. Errores y mensajes

- **Decisión**: mapa de `outcome.code`/`decline_code` de Culqi a mensajes en español (fondos insuficientes, tarjeta robada/perdida, CVV incorrecto, fraude, error de procesamiento); lo desconocido cae en un mensaje genérico sin detalles internos.

## R7. Llaves y entorno

- **Decisión**: `pk_`/`sk_` del mismo entorno (`test`/`live`) validadas al arrancar; `live` solo con `NODE_ENV=production`. La pública se sirve por `GET /purchases/config`.
- **Razón**: la web no necesita variables de compilación ni se reconstruye al rotar llaves.

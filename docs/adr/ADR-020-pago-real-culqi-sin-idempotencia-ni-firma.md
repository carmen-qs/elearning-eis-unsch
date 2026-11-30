# ADR-020: Pago real con Culqi: sin idempotencia nativa y avisos sin firma

- **Estado**: aprobada
- **Fecha**: 2026-11-30
- **Amplía**: ADR-017 (idempotencia en tres capas y reconciliación de pagos)

## Contexto

Para pagar con tarjeta o Yape en modo integración se usa Culqi (referencia técnica en
[`docs/culqi-referencia.md`](../culqi-referencia.md)). Dos hechos de su documentación condicionan el diseño:

1. **La API de Crear cargo no tiene cabecera de idempotencia.** Reintentar un `POST /v2/charges` cuyo
   resultado se desconoce (timeout, 5xx, red) puede cobrar dos veces.
2. **Los webhooks no se firman** (no hay HMAC ni secreto en la documentación). Cualquiera que conozca la
   URL puede enviar un aviso que diga "pagado".

## Decisión

**Idempotencia propia, sin reintentos a ciegas** (amplía ADR-017):

- Se conservan las tres capas: clave `Idempotency-Key` en Redis (`SET NX`), índices únicos en PostgreSQL y un
  solo pago `PENDING` por (estudiante, curso).
- Un token de Culqi se consume al cobrar: se guarda su **hash** (`payments.token_hash`, único) y un segundo
  pago con el mismo token se rechaza con `409 PAYMENT_TOKEN_REUSED` antes de llamar a Culqi.
- `CulqiGateway` **nunca reintenta** `POST /charges`. Timeout, red caída, 5xx y 429 dejan el pago
  `PENDING`; el reconciliador consulta (nunca vuelve a cobrar). El id del pago viaja en
  `metadata.payment_id`; como Culqi no filtra la lista por metadata, la consulta usa `GET /charges/{id}` si ya
  se conoce el `chr_…`, o un listado acotado por monto y ventana de fechas comparando `metadata`.
- El monto lo fija el servidor (nunca el navegador) y debe estar en el rango de Culqi (100 a 9 999 900
  céntimos).

**Webhook sin firma ⇒ re-consulta**:

- El cuerpo del aviso no se cree. Se toma solo un puntero (`event.id` y el id del cargo, de `data`, que es un
  string JSON) y se hace `GET /charges/{id}` con la llave secreta. El pago afectado (`metadata.payment_id`)
  y su estado salen **de la respuesta de Culqi**, no del aviso.
- Cada `event.id` se registra en `processed_gateway_events` en la **misma transacción** que cierra el pago:
  un aviso repetido no produce efectos y no vuelve a consultar a Culqi. Los eventos de dominio salen por el
  outbox (ADR-016).
- Aviso ilegible, de tipo no soportado, de un cargo inexistente o ajeno ⇒ se ignora con `200`. Si Culqi no
  responde al re-consultar, también `200` (el reconciliador cierra el pago).

**3DS**: la respuesta `200` con `action_code: REVIEW` deja el pago `PENDING` con `three_ds_required`. La web
completa Culqi3DS y llama `POST /purchases/{id}/3ds`; el servidor reenvía a Culqi **el mismo token** con
`authentication_3DS` (los parámetros que devolvió Culqi3DS, sin tocarlos) **una sola vez** (reclamo atómico
del pago ⇒ un doble clic no cobra dos veces). Es la única excepción a "un token, un cargo". Un 3DS no
completado en 15 minutos hace expirar el pago.
_Fuente_: demo oficial de Culqi
[`culqi/culqi-python-demo-checkoutv4-culqi3ds`](https://github.com/culqi/culqi-python-demo-checkoutv4-culqi3ds),
archivos `static/js/main.js` (carga de `https://3ds.culqi.com`, `Culqi3DS.initAuthentication(tokenId)`, mensaje
`parameters3DS`) y `static/js/services/impl/index.js` (`authentication_3DS: { ...parameters3DS }` con el mismo
`source_id`). No existe una demo de Node.js; los nombres de los campos de `parameters3DS` no se interpretan
(se reenvían tal cual).

**Navegador**: Checkout Custom (`https://js.culqi.com/checkout-js`), no el v4 obsoleto; solo la llave pública,
entregada en `GET /purchases/config`; solo tarjeta y Yape (sin órdenes).

**Selección de pasarela**: `PAYMENT_GATEWAY=culqi|fake`. La pasarela falsa sigue siendo la de CI y de todas las
pruebas automáticas (ninguna llama a Culqi).

## Consecuencias

- Un cobro duplicado es imposible por construcción (reserva, índices únicos, token de un solo uso, sin
  reintentos, reclamo atómico del 3DS); un resultado desconocido se resuelve consultando, con retraso máximo
  de unos 90 s (edad mínima de 60 s + intervalo de 30 s del reconciliador).
- Un aviso falsificado no puede cambiar un pago: como mucho provoca una consulta a Culqi. Riesgo residual:
  inundar el endpoint con avisos falsos genera consultas; se mitiga en el despliegue (limitación de peticiones
  del borde, spec 012).
- Un 3DS abandonado (el banco aún no cobró nada) se reemplaza al empezar un nuevo intento del mismo curso; un
  pago pendiente sin 3DS (resultado desconocido) nunca se reemplaza: sigue bloqueando hasta que se concilie.
- **Validado en el sandbox de integración (2026-11-30)**: el listado `GET /charges` acepta `amount`,
  `creation_date_from`, `creation_date_to` y `limit` y devuelve `metadata.payment_id`; un cargo consultado trae
  `outcome.type` (`venta_exitosa` aprueba; `operacion_denegada` rechaza, con `outcome.decline_code`); `paid` es
  `false` aun en ventas exitosas (no se usa); `charge.creation.failed` entrega el cargo como `data.chargeId`
  (no `data.id`); `Culqi3DS.settings.charge.totalAmount` funciona en céntimos; tarjetas 3DS de la documentación
  (`4456 5300 0000 1005` sin challenge, `…1013` fallo de autenticación) con el correo `review@culqi.com`.
  Los códigos de rechazo con mensaje propio son los de la documentación de tarjetas de prueba (`insufficient_funds`
  se comprobó con Culqi real); cualquier otro cae en un mensaje genérico.

## Alternativas descartadas

- Enviar un `Idempotency-Key` a Culqi: se ignoraría y daría falsa seguridad.
- Secreto en la URL del webhook: quedaría en logs y en el panel.
- Formulario propio de tarjeta: ampliaría el alcance PCI.
- Confiar en `data` del aviso: es justo lo que un atacante controla.

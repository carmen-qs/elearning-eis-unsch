# Referencia técnica de Culqi para la integración real (modo integración)

Consultado el 30/11/2026 en la documentación oficial, leída con un navegador real
(docs.culqi.com y apidocs.culqi.com se generan con JavaScript).
Resumen técnico propio; las URLs son la fuente para verificar cada dato.

## 1. Entornos y llaves

- Dos entornos que funcionan igual: **Integración** (solo acepta tarjetas de prueba) y
  **Producción** (transacciones reales). La API es la misma; el entorno lo decide la llave.
- Llave pública `pk_test_…` / `pk_live_…`: no es secreta, solo puede crear tokens; va en el frontend.
- Llave privada `sk_test_…` / `sk_live_…`: secreta, solo en el servidor; puede hacer cualquier petición.
- Dónde obtenerlas: Panel de integración (mismo usuario y contraseña del CulqiPanel) →
  "Desarrollo / API Keys". La privada se ve con "Ver". Se pueden renovar con "Renovar".
- Pasar a producción = cambiar llaves de integración por las de producción.
- Fuentes: https://docs.culqi.com/es/documentacion/pagos-online/integracion-vs-produccion
  y https://docs.culqi.com/es/documentacion/pagos-online/llaves

## 2. Checkout (frontend) — usar Checkout Custom

- El **Checkout v4** (`https://checkout.culqi.com/js/v4`) está marcado como "dejará de estar
  disponible pronto". Usar el **Checkout Custom**.
- Script: `https://js.culqi.com/checkout-js`
- Configuración (objetos JS):
  - `settings`: `title`, `currency` (obligatorio, "PEN"), `amount` (en céntimos; requerido para Yape),
    `order` (solo para PagoEfectivo/billeteras/Cuotéalo; si va vacío, solo muestra tarjetas).
  - `client`: `email`, `firstName`, `lastName` (prellenar datos del cliente).
  - `options`: `lang` ("auto"/"es"/"en"), `installments`, `modal` (true = popup),
    `container` (opcional, id de div para embebido), `paymentMethods`
    `{ tarjeta, yape, billetera, bancaMovil, agente, cuotealo }`, `paymentMethodsSort`.
  - `appearance` (opcional): `theme`, `menuType`, `logo`, `defaultStyle` (colores) o `variables`/`rules` CSS.
- Uso:
  `const Culqi = new CulqiCheckout(publicKey, { settings, client, options, appearance });`
  `Culqi.culqi = handleCulqiAction;` y `Culqi.open()` en el clic del botón de pago.
- En `handleCulqiAction`: si `Culqi.token` existe → enviar `Culqi.token.id` al backend y `Culqi.close()`;
  si `Culqi.order` → orden creada; si no → `Culqi.error`.
- La tarjeta nunca toca nuestro servidor (PCI DSS); solo viaja el id del token.
- Para el proyecto: habilitar `tarjeta: true` y `yape: true`; el resto en false (no usamos órdenes).
- Fuente: https://docs.culqi.com/es/documentacion/checkout/checkout-custom

## 3. Crear cargo (backend)

- `POST https://api.culqi.com/v2/charges`
- Headers: `Authorization: Bearer sk_test_…`, `Content-Type: application/json`.
- Body obligatorio: `amount` (entero en céntimos, 100..9999900), `currency_code` ("PEN"|"USD"),
  `email` (5..50), `source_id` (id del token: `tkn_…` tarjeta, `ype_…` Yape).
- Opcionales útiles: `description` (5..80), `metadata` (objeto; p. ej. `{ order_id, user_id, course_id }`,
  visible en el CulqiPanel para conciliar), `antifraud_details` (`first_name`, `last_name`, `address`,
  `address_city`, `country_code`, `phone_number`), `capture` (por defecto true), `installments`.
- Respuestas: **201** cargo creado (objeto `charge` con `id` `chr_…`, `outcome.type` p. ej. `venta_exitosa`,
  `outcome.code`, `user_message`, `reference_code`, `duplicated`);
  **200** con `action_code: "REVIEW"` = el banco pide autenticación 3DS (ver Culqi3DS).
  Errores devuelven un objeto de error con mensaje para el usuario.
- **Idempotencia:** la API de Culqi **no documenta** un header de idempotencia (no existe
  `Idempotency-Key` en Crear cargo). La idempotencia la garantiza nuestro sistema: clave propia en
  Redis + índice único en BD, y un solo cargo por token (un token se usa una vez).
  La respuesta trae el campo `duplicated`.
- Consultar cargo: `GET https://api.culqi.com/v2/charges/{id}` con la llave privada.
- Fuentes: https://docs.culqi.com/es/documentacion/pagos-online/cargo-unico/cargos
  y https://apidocs.culqi.com/#tag/Cargos/operation/crear-cargo

## 4. Webhooks

- Se registran en el CulqiPanel: sección **Eventos → Webhooks → +Añadir**, se elige el evento y se pega la URL.
- Eventos de cargos: `charge.creation.succeeded`, `charge.creation.failed`, `charge.expired`,
  `charge.update.succeeded`, `charge.capture.succeeded`, entre otros. Devoluciones: `refund.creation.succeeded`.
- Cuerpo que llega: `{ object: "event", id: "evt_…", type, creation_date, data }`, donde **`data` es un
  string JSON** con el recurso completo (hay que hacer `JSON.parse(data)`).
- **Autenticación:** la documentación **no describe firma ni HMAC** de los webhooks. Por eso, el aviso
  no debe creerse por sí mismo: al recibirlo, **re-consultar** con la llave privada
  `GET https://api.culqi.com/v2/events/{id}` (o `GET /v2/charges/{chargeId}`) y actuar solo sobre lo que
  responde la API. Responder 200 rápido y procesar de forma idempotente por `event.id`.
- Para pagos con tarjeta/Yape el resultado del cargo es **síncrono** (respuesta de `POST /v2/charges`);
  el webhook sirve como respaldo/conciliación (y es imprescindible para órdenes, que no usamos).
- Fuentes: https://docs.culqi.com/es/documentacion/pagos-online/webhooks
  y https://apidocs.culqi.com/ (secciones "Webhooks" y "Eventos")

## 5. Tarjetas de prueba

- Página: https://docs.culqi.com/es/documentacion/pagos-online/tarjetas-de-prueba
  (los números deben copiarse directamente de esa página).
- Contiene: tarjetas de **venta exitosa** (débito y crédito de varias marcas), tarjetas de **error**
  con su código (`stolen_card`, `lost_card`, `insufficient_funds`, `incorrect_cvv`, `fraudulent`,
  `processing_error`, etc.) y tarjetas de **3DS** (usar el correo `review@culqi.com`).
- **Yape de prueba:** celular `900 000 001`, código de verificación de 6 dígitos cualquiera.

## 6. Otros

- Fees y montos: los montos siempre en céntimos (S/ 49.90 → 4990).
- Culqi3DS (autenticación adicional del banco): https://docs.culqi.com/es/documentacion/culqi-3ds
- Librerías oficiales (no hay de Node.js oficial listada; usar `fetch` contra la API REST):
  https://github.com/orgs/culqi/repositories

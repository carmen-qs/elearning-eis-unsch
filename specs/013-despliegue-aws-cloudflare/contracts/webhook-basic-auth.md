# Contrato: Basic Auth opcional del webhook de Culqi (`services/purchase`)

Cambio en `services/purchase/openapi.yaml` (se aplica **antes** que el código, principio V).

## OpenAPI (delta)

```yaml
paths:
  /webhooks/payment:
    post:
      description: |
        (texto actual) …
        Si el servicio tiene configurados `CULQI_WEBHOOK_USER` y `CULQI_WEBHOOK_PASSWORD`, el aviso debe traer
        `Authorization: Basic base64(usuario:contraseña)` (lo envía Culqi con los datos del CulqiPanel). Sin esa
        cabecera, con otro esquema o con credenciales incorrectas responde 401 **sin leer el cuerpo y sin consultar
        a Culqi**. Sin variables configuradas no se exige (comportamiento anterior). La re-consulta a Culqi sigue
        siendo la única que decide el estado del pago.
      security:
        - {}                      # sin credenciales configuradas
        - culqiWebhookBasic: []   # con credenciales configuradas
      responses:
        '200': (sin cambios)
        '401':
          description: Falta la autenticación Basic del webhook o no coincide (`UNAUTHORIZED`)
          headers:
            WWW-Authenticate:
              schema: { type: string, example: 'Basic realm="culqi-webhook"' }
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Error' }
components:
  securitySchemes:
    culqiWebhookBasic:
      type: http
      scheme: basic
      description: Opcional. Usuario y contraseña configurados en el CulqiPanel (Integración y Producción distintos).
```

## Comportamiento verificable

| # | Config | Petición | Respuesta | ¿Lee cuerpo? | ¿Llama a Culqi? |
|---|---|---|---|---|---|
| 1 | sin variables | aviso válido sin `Authorization` | 200 (como hoy) | sí | sí |
| 2 | con variables | `Basic` correcto | 200 | sí | sí |
| 3 | con variables | sin `Authorization` | 401 + `WWW-Authenticate` | no | no |
| 4 | con variables | `Basic` con contraseña incorrecta | 401 | no | no |
| 5 | con variables | `Basic` con usuario incorrecto | 401 | no | no |
| 6 | con variables | `Bearer …` u otro esquema | 401 | no | no |
| 7 | con variables | `Basic` con base64 inválido o sin `:` | 401 | no | no |
| 8 | solo una variable con valor | arranque | el servicio no arranca (error de configuración) | — | — |
| 9 | cualquiera | cualquier rechazo o aceptación | los registros no contienen la cabecera, el usuario ni la contraseña | — | — |

Cuerpo del 401 (formato de `AppError` compartido):

```json
{ "error": { "code": "UNAUTHORIZED", "message": "Aviso no autorizado" } }
```

## Variables (`.env.example`, solo marcadores)

```dotenv
# Webhook de Culqi con HTTP Basic (opcional). Vacías = no se exige. Deben coincidir con el CulqiPanel.
CULQI_WEBHOOK_USER=
CULQI_WEBHOOK_PASSWORD=
```

## Borde

- URL pública: `https://elearning.kawsayyuyay.site/api/purchase/webhooks/payment`.
- nginx: `limit_req` por IP real en esa ruta (5 r/s, ráfaga 10) → 429 al excederlo.
- Cloudflare: regla de límite de peticiones manual (research R12).

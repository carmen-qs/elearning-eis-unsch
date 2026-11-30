# Implementation Plan: Pago real con Culqi

**Branch**: `feat/culqi-real` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/011-pago-real-culqi/spec.md`. Referencia técnica: `docs/culqi-referencia.md`.

## Summary

Se reemplaza el adaptador parcial de Culqi (`culqi-gateway.ts`) por uno completo detrás del puerto
`PaymentGateway`, y se añade el Checkout Custom de Culqi en la web. Hechos que gobiernan el diseño
(ver `research.md`): Culqi **no tiene idempotencia nativa** y **no firma los webhooks**. Por eso:

1. Idempotencia **nuestra**: se mantienen las tres capas del ADR-017 y se añade un **token de un solo uso**
   (huella única en BD). Un cargo de resultado desconocido nunca se reintenta: se consulta.
2. El webhook **no se cree**: se extrae solo un puntero (`event.id`, id del cargo), se **re-consulta**
   `GET /v2/charges/{id}` con la llave secreta y solo esa respuesta decide. Se deduplica por `event.id`.
3. El navegador usa solo la llave pública; la tarjeta/Yape nunca toca nuestros servicios.

## Technical Context

**Language/Version**: TypeScript, Node 22 (Express en `services/purchase`; Next.js App Router en `apps/web`).

**Primary Dependencies**: sin SDK de Culqi (`fetch` + `AbortSignal.timeout`); `zod`, Prisma 7, ioredis existentes. Web: script `https://js.culqi.com/checkout-js` cargado en el cliente.

**Storage**: PostgreSQL (esquema `purchase`, vía PgBouncer) + Redis (clave de idempotencia). Una migración nueva: `payments.token_hash` único y tabla `processed_gateway_events`.

**Testing**: Vitest (unitarias + integración con Testcontainers); respuestas de Culqi simuladas con `fetchImpl`; Playwright e2e con pasarela falsa. Ninguna prueba automática llama a Culqi.

**Target Platform**: contenedores Linux sin estado (escala horizontal).

**Project Type**: web-service (purchase) + web-app (web).

**Performance Goals**: cobro síncrono con tope de 8 s; aviso respondido en < 1 s (la consulta a Culqi corre tras responder 200).

**Constraints**: sin secretos en repo/logs; llaves `*_test_` salvo producción explícita; PCI: solo viaja el id del token.

**Scale/Scope**: pico de compras concurrentes por curso; 1 pago pendiente por (estudiante, curso).

## Constitution Check

| Principio           | Cumple | Nota                                                                                                                      |
| ------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------- |
| I Sin estado        | ✅     | Todo estado en Postgres/Redis; el token y los eventos se registran en BD.                                                 |
| II Hexagonal        | ✅     | Culqi vive en `infrastructure/gateway`; el puerto crece sin filtrar tipos de Culqi al dominio; sigue el adaptador `fake`. |
| III Spec primero    | ✅     | Spec → plan → tareas → aprobación explícita del plan **antes de implementar**.                                            |
| IV Prueba primero   | ✅     | Cada tarea de código parte de una prueba que falla; cobertura ≥ 70 % en application/domain.                               |
| V Contratos primero | ✅     | `openapi.yaml` se actualiza antes del código (ver `contracts/`).                                                          |
| VI Datos            | ✅     | Migración versionada; acceso por PgBouncer; esquema propio.                                                               |
| VII Seguridad       | ✅     | Llaves por entorno, validadas al arrancar sin imprimir valores; webhook no confiable.                                     |
| VIII UX             | ✅     | Textos en español, estados con `aria-live`, foco gestionado en el modal.                                                  |
| IX Observabilidad   | ✅     | Logs JSON con `requestId`/`paymentId`; nunca token ni llaves.                                                             |
| X Simplicidad       | ✅     | Sin SDK; sin órdenes; sin tablas de intentos.                                                                             |

Sin violaciones; la sección de complejidad queda vacía. Re-evaluado tras el diseño: sin cambios.

## Project Structure

### Documentation (this feature)

```text
specs/011-pago-real-culqi/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/purchase-changes.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks
```

### Source Code

```text
services/purchase/
├── openapi.yaml                                   # + GET /purchases/config, 3DS, webhook sin firma
├── prisma/schema.prisma + migrations/             # token_hash, processed_gateway_events
└── src/
    ├── application/ports/index.ts                 # ChargeResult +requires_action; PaymentGateway.resolveWebhook
    ├── application/use-cases/purchase-course.ts   # huella del token, 202 con acción 3DS
    ├── application/use-cases/resolve-payment.ts   # webhook: re-consulta + dedupe por event.id
    ├── application/use-cases/confirm-3ds.ts       # NUEVO: cierra el pago tras 3DS
    ├── infrastructure/config.ts                   # CULQI_PUBLIC_KEY, validación pk/sk, coherencia test/live
    ├── infrastructure/gateway/culqi-gateway.ts    # reescrito (cargo, consulta, eventos, mapeo de errores)
    ├── infrastructure/gateway/culqi-messages.ts   # NUEVO: códigos de Culqi → mensajes en español
    ├── infrastructure/gateway/fake-gateway.ts     # se adapta al puerto (conserva HMAC propio de pruebas)
    ├── infrastructure/prisma/*                    # huella única y eventos procesados
    └── http/routes/{purchase,webhook}.routes.ts   # /purchases/config, /purchases/{id}/3ds, /webhooks/payment
apps/web/
├── src/components/Checkout.tsx                    # fake: UI actual; culqi: Checkout Custom
├── src/lib/culqi-checkout.ts                      # NUEVO: carga del script y puente de eventos
└── src/lib/checkout-state.ts                      # + fases `verifying3ds`
docs/adr/ADR-020-pago-real-culqi-sin-idempotencia-ni-firma.md
services/purchase/README.md                        # configuración, túnel, paso a producción
infra/docker-compose.yml, .env.example             # CULQI_PUBLIC_KEY, ENV de la web
```

**Structure Decision**: sin servicios nuevos. Los cambios se reparten entre `purchase` y `web`.

## Diseño por tema

- **Cobro** (`POST /v2/charges`): `amount` en céntimos, `currency_code: 'PEN'`, `email`, `source_id` (`tkn_`/`ype_`), `description` ≤ 80, `metadata: { payment_id, user_id, course_id }`. Sin header de idempotencia (no existe). Respuesta 201 → aprobado; 200 con `action_code: REVIEW` → `requires_action`; 4xx con `type: card_error` → rechazado con mensaje traducido; 5xx/timeout/red/429 → `GatewayUnavailableError` (pendiente, **sin reintento**).
- **Un cargo por pago**: orden existente (reserva Redis → índices únicos → un `PENDING` por usuario/curso) + `token_hash = sha256(token)` único: un token reutilizado se rechaza antes de llamar a Culqi.
- **Resultado desconocido**: el pago queda `PENDING`; el reconciliador consulta. Culqi no filtra por `metadata`: `lookup` usa el listado acotado (correo + monto + ventana de fechas alrededor de `createdAt`) y compara `metadata.payment_id`; si el cargo se conoció por webhook ya está el `chr_` guardado y se consulta por id. Detalle por validar en sandbox (quickstart, paso 6).
- **3DS**: el cargo inicial responde `REVIEW`; el pago queda `PENDING` con respuesta 202 y `action: { type: 'three_ds', … }`. La web completa la autenticación con la librería de Culqi y llama `POST /purchases/{id}/3ds` con los parámetros; el servidor completa el cargo y resuelve. Los detalles exactos (librería, parámetros) se confirman al implementar la historia 5 contra https://docs.culqi.com/es/documentacion/culqi-3ds; si la documentación obliga a un segundo `POST /charges` con el mismo token, se documenta como excepción acotada al token de 3DS.
- **Webhook**: `POST /webhooks/payment` responde 200 de inmediato; después `resolveWebhook` parsea (`data` es string JSON), toma el id del cargo, hace `GET /v2/charges/{id}`, lee `metadata.payment_id` **de la respuesta de Culqi** (no del aviso), resuelve el pago y registra `event.id` en `processed_gateway_events` en la misma transacción. Cuerpo inválido, tipo no soportado, cargo inexistente o ajeno → ignorado y registrado.
- **Selección de pasarela**: `PAYMENT_GATEWAY=culqi|fake`. Con `culqi`: exige `CULQI_SECRET_KEY` (`sk_test_`/`sk_live_`) y `CULQI_PUBLIC_KEY` (`pk_…`) del mismo entorno; `sk_live_` fuera de producción (`NODE_ENV`) hace fallar el arranque. `PAYMENT_WEBHOOK_SECRET` deja de ser obligatorio con Culqi (el fake lo conserva para sus pruebas).
- **Web**: `GET /api/purchase/purchases/config` devuelve `{ gateway, publicKey }` (la pública no es secreta); con `fake` se mantiene el formulario actual de tarjetas de prueba; con `culqi` se carga el script, se crea `new CulqiCheckout(pk, { settings:{title,currency:'PEN',amount}, client:{email}, options:{paymentMethods:{tarjeta:true,yape:true,billetera:false,bancaMovil:false,agente:false,cuotealo:false}}})`, `Culqi.culqi` envía `Culqi.token.id` a `POST /purchases` (con `Idempotency-Key`) y cierra el modal. Estados: `paying` → `verifying3ds` → `paid` | `rejected` | `error`.

## Riesgos y cómo se cubren

| Riesgo                                      | Mitigación                                                                                                  |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Listado de cargos sin filtro por referencia | Guardar `chr_` en cuanto se conoce; listado acotado; validar en sandbox; alarma si hay pendientes > 10 min. |
| Detalle exacto de 3DS                       | Historia 5 aislada (P2); se confirma contra la documentación y el sandbox antes de implementarla.           |
| Avisos falsos o duplicados                  | Re-consulta obligatoria + deduplicación por `event.id`; pruebas con aviso inventado.                        |
| Llave live por error                        | Validación de arranque; solo llaves `test` en esta fase.                                                    |

## Complexity Tracking

Sin violaciones de la constitución.

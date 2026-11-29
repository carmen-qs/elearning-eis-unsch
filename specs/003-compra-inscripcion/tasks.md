# Tasks: Módulo de Compra e Inscripción

**Input**: `/specs/003-compra-inscripcion/` (spec.md, plan.md, research.md, data-model.md, contracts/, quickstart.md), [ADR-016](../../docs/adr/ADR-016-outbox-transaccional-del-catalogo.md) y [ADR-017](../../docs/adr/ADR-017-idempotencia-y-reconciliacion-de-pagos.md).

**Tests**: obligatorios y **antes** de la implementación (deben fallar primero). Cobertura ≥ 70 % en `domain` y `application`; cada endpoint con prueba de integración.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: paralelizable. Rutas desde la raíz. `P` = `services/purchase`, `C` = `services/catalog`.
- Las pruebas viven en `P/tests/{unit,integration}`. Reglas de datos: `data-model.md`.

## Phase 1: Setup

- [x] T001 Añadir a `P/package.json` dependencias y scripts como `C/package.json` (zod, prisma 7.10.1, `@prisma/client`, `@prisma/adapter-pg`, `pg`, vitest, supertest, testcontainers, ajv, yaml, jose; scripts `test`, `test:coverage`, `test:integration`, `prisma:generate`, `prisma:migrate`, lint con `tests`)
- [x] T002 [P] Crear `P/vitest.config.ts` (proyectos unit/integration, umbrales 70 % en domain y application), `P/prisma.config.ts`, `P/.gitignore`, ajustar `P/tsconfig.json` e incluir `tests/`
- [x] T003 [P] Añadir variables de purchase a `.env.example` (solo marcadores): `PORT_PURCHASE`, `AUTH_JWKS_URL`, `CATALOG_BASE_URL`, `PAYMENT_GATEWAY` (`fake|culqi`), `ALLOW_FAKE_GATEWAY`, `CULQI_SECRET_KEY`, `CULQI_API_URL`, `PAYMENT_WEBHOOK_SECRET`, `PURCHASE_RATE_LIMIT`, `RECONCILE_INTERVAL_MS`; y al servicio `purchase` de `infra/docker-compose.yml`
- [x] T004 [P] Añadir `pnpm --filter @eis/purchase prisma:generate` al job `test` de `.github/workflows/ci.yml`

## Phase 2: Foundational (bloquea las historias)

### Tests first

- [x] T005 [P] Pruebas unitarias de `domain`: `pricing` (descuento redondeado, 100 %, precio 0), `coupon` (vigencia, usos, normalización), `access-window` (upcoming/open/closed), `enrollment` (acceso vigente PAID/FREE), `payment` (transiciones válidas e inválidas) en `P/tests/unit/domain/*.test.ts`
- [x] T006 [P] Pruebas unitarias de `FakePaymentGateway` y `CulqiAdapter` (servidor HTTP simulado: aprobado, rechazado, timeout, `lookup`, firma de webhook válida/ inválida, sin credenciales reales) en `P/tests/unit/infrastructure/gateway.test.ts`
- [x] T007 [P] Prueba de configuración (`loadConfig`: obligatorias, `fake` prohibido en producción, mensajes sin valores) en `P/tests/unit/config.test.ts`
- [x] T008 Arnés de integración `P/tests/integration/helpers/harness.ts` (Postgres con migraciones + Redis con Testcontainers, JWKS y emisión de JWT de prueba, catálogo simulado, gateway falso inyectable), basado en `C/tests/integration/helpers/harness.ts`

### Implementation

- [x] T009 `P/prisma/schema.prisma` y migración SQL inicial (`data-model.md`: CHECK, únicos, índices parciales) en `P/prisma/migrations/`
- [x] T010 [P] `P/src/domain/*` (pricing, coupon, access-window, enrollment, payment, errors) hasta que pasen T005
- [x] T011 [P] Puertos en `P/src/application/ports/*` (PaymentGateway, CourseDirectory, IdempotencyStore, RateLimiter, PurchaseRepository, CouponRepository, EnrollmentRepository, Outbox, EventPublisher, Clock, AuditLog, Logger)
- [x] T012 [P] `P/src/infrastructure/config.ts` (zod; errores sin valores)
- [x] T013 [P] Adaptadores de pasarela `P/src/infrastructure/gateway/{fake,culqi}.ts` (tokens falsos `tok_ok|tok_declined|tok_timeout|tok_pending`)
- [x] T014 [P] Adaptadores Prisma: cliente (PgBouncer), unidad de trabajo, repositorios, outbox, auditoría en `P/src/infrastructure/prisma/*`
- [x] T015 [P] Adaptadores Redis: idempotencia (`SET NX`, huella), límite de tasa, publicador `XADD` en `P/src/infrastructure/redis/*`; adaptador HTTP `CourseDirectory` con caché en `P/src/infrastructure/catalog/*`
- [x] T016 Relé del outbox (copiado de catalog, solo `event`) en `P/src/infrastructure/outbox/outbox-relay.ts` con su prueba de integración
- [x] T017 `P/src/http/app.ts`, middleware (auth-guard con JWKS, `requireRole`, `requireVerifiedEmail`, validate, errores de dominio → `AppError` en español, redacción de `paymentToken` en logs), `P/src/container.ts`, `P/src/main.ts`

**Checkpoint**: unitarias de la fase en verde; `GET /health` con Postgres y Redis.

## Phase 3: User Story 1 — Compra de pago idempotente (P1) 🎯 MVP

### Tests (primero)

- [x] T018 [P] [US1] Unitarias de `PurchaseCourseUseCase` (feliz, repetición, huella distinta, en curso, rechazo, timeout→pendiente, ya inscrito, curso no publicado, no de pago, Redis caído, límite de tasa) con puertos falsos en `P/tests/unit/application/purchase-course.test.ts`
- [x] T019 [P] [US1] Integración `POST /purchases` (201, 200 repetido, 409, 402, 202, 401/403, 404, 400, 429, 503) y 50 peticiones concurrentes con la misma clave = un cobro, en `P/tests/integration/purchase.test.ts`
- [x] T020 [P] [US1] Integración del reconciliador y del webhook (`P/tests/integration/reconcile-webhook.test.ts`): pendiente→PAID tras `tok_timeout`, webhook con firma inválida 401, webhook repetido idempotente, expiración a 24 h

### Implementation

- [x] T021 [US1] `PurchaseCourseUseCase` y `IdempotencyGuard` en `P/src/application/use-cases/purchase-course.ts`
- [x] T022 [US1] `ResolvePaymentUseCase` (usado por reconciliador y webhook) y trabajos periódicos en `P/src/application/use-cases/resolve-payment.ts`, `P/src/infrastructure/jobs/reconciler.ts`
- [x] T023 [US1] Rutas `POST /purchases`, `POST /webhooks/payment` (cuerpo crudo), esquemas Zod, 402/409/202 y `Idempotent-Replayed`
- [x] T024 [US1] Eventos `enrollment.created` y `payment.confirmed` al outbox en la misma transacción

## Phase 4: User Story 2 — Inscripción gratuita (P1)

- [x] T025 [P] [US2] Unitarias `EnrollFreeUseCase` y `ExpireFreeEnrollmentsUseCase` en `P/tests/unit/application/enroll-free.test.ts`
- [x] T026 [P] [US2] Integración `POST /enrollments/free`, `GET /enrollments/me`, `GET /enrollments/me/{courseId}/access` y vencimiento (reloj controlado) en `P/tests/integration/enrollments.test.ts`
- [x] T027 [US2] Casos de uso, rutas y trabajo de vencimiento (`SKIP LOCKED`, `enrollment.expired` una vez) en `P/src/**`

## Phase 5: User Story 3 — Cupones (P2)

- [x] T028 [P] [US3] Unitarias de cupones y cotización (`QuoteUseCase`, `CreateCouponUseCase`, liberación) en `P/tests/unit/application/coupons.test.ts`
- [x] T029 [P] [US3] Integración `POST/GET /coupons`, `/coupons/{id}/deactivate`, `POST /purchases/quote`, compra con cupón, cupón de 1 uso con 20 compras concurrentes, liberación por rechazo, 100 %, 403, en `P/tests/integration/coupons.test.ts`
- [x] T030 [US3] Repositorio con reserva atómica (`UPDATE … RETURNING`), casos de uso, rutas, auditoría; integrar el cupón en `PurchaseCourseUseCase`

## Phase 6: User Story 4 — Historial (P3)

- [x] T031 [P] [US4] Integración `GET /purchases/me` y `GET /purchases/{id}` (aislamiento entre usuarios, paginación, vacío) en `P/tests/integration/history.test.ts`
- [x] T032 [US4] Casos de uso y rutas de historial

## Phase 7: User Story 5 — Eventos y proyección en el catálogo (P1)

- [x] T033 [P] [US5] Integración del stream en purchase: el relé publica los tres eventos con el formato de `contracts/redis-and-events.md` y es idempotente ante reintentos (`P/tests/integration/events.test.ts`)
- [x] T034 [P] [US5] En catalog, pruebas unitarias e integración del consumidor (`XREADGROUP`, `XAUTOCLAIM`, upsert idempotente, expirados) y de `ProjectedEnrollmentChecker` en `C/tests/**`
- [x] T035 [US5] En catalog: migración `catalog.enrollments`, consumidor, `ProjectedEnrollmentChecker`, `ENROLLMENT_CHECKER=projected` como predeterminado, `.env.example` y contrato `redis-and-events.md` de catalog actualizado

## Phase 8: Pulido

- [x] T036 [P] Prueba de contrato Ajv de `P/openapi.yaml` (cada ruta documentada y respuestas reales válidas) y prueba de que todo código de error tiene mensaje en español, en `P/tests/integration/openapi-contract.test.ts`
- [x] T037 [P] Escenario k6 `tests/load/purchase.js` (compras con gateway falso, claves repetidas) y documentarlo en `tests/load/README.md`
- [x] T038 [P] `P/README.md`, `P/Dockerfile` (prisma generate), perfil `apps` del compose y nginx `/api/purchase`; sección en `infra/README.md`
- [x] T039 Verificar `quickstart.md` de punta a punta, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @eis/purchase test:coverage` y `test:integration`
- [x] T040 Revisión independiente de seguridad y arquitectura del código nuevo; corregir CRITICAL y HIGH

## Dependencias

Setup → Foundational → US1 → (US2, US3, US4 en paralelo; US3 modifica el caso de uso de US1) → US5 → Pulido.

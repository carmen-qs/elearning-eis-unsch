# Implementation Plan: Módulo de Compra e Inscripción

**Branch**: `003-compra-inscripcion` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

## Summary

Servicio `services/purchase` sin estado, hexagonal, que cobra cursos de pago a través del puerto
`PaymentGateway`, inscribe gratis en cursos gratuitos dentro de su ventana, gestiona cupones de la
Dirección, lista el historial y publica `enrollment.created` / `enrollment.expired` /
`payment.confirmed` mediante **outbox transaccional** en el stream Redis `purchase:events`
(ADR-016 reutilizado, ADR-017 nuevo).

Un intento nunca cobra dos veces por **tres barreras**: (1) reserva `SET NX` de la clave de
idempotencia en Redis (24 h) con huella de la solicitud; (2) índices únicos en PostgreSQL
`(user_id, idempotency_key)` y de un solo pago pendiente por (usuario, curso); (3) la clave se envía
también a la pasarela como referencia del cargo (el id del pago), de modo que un cargo
desconocido tras un timeout se recupera consultando por esa referencia (reconciliador).

El catálogo gana un consumidor del stream que mantiene `catalog.enrollments` y un
`ProjectedEnrollmentChecker` que sustituye al verificador falso.

## Technical Context

**Language/Version**: TypeScript 5.9 estricto, Node.js 22

**Primary Dependencies**: Express 5, Zod 4, Prisma 7.10.1 + `@prisma/adapter-pg` (como catalog),
`@eis/shared` (auth-guard, `requireRole`, `requireVerifiedEmail`, redis, logger, AppError), `jose`
vía shared, `fetch` nativo (Culqi y catálogo; sin SDK)

**Storage**: PostgreSQL 16, esquema `purchase` por PgBouncer (DIRECT_URL solo migraciones); Redis 7
(idempotencia, límite de tasa, caché de cursos, stream de eventos)

**Testing**: Vitest (unit en `domain`/`application` ≥ 70 %); Supertest + Testcontainers
(PostgreSQL y Redis reales) por endpoint; prueba de contrato Ajv contra `openapi.yaml`; k6

**Target Platform**: contenedor Linux Node 22 alpine tras nginx

**Project Type**: web-service

**Performance Goals**: SC-005 p95 < 1 s a 500 req/s (sin la pasarela); SC-001 un cobro por intento

**Constraints**: sin estado en instancia; sin secretos en el repositorio; nunca guardar datos de
tarjeta; fallar cerrado si Redis no responde; mensajes en español

**Scale/Scope**: picos de compras al abrir un curso popular (cientos/min); 13 rutas; 5 historias

## Constitution Check

| Principio          | Cumplimiento                                                                                                                                                                                                                                          | Estado                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| I. Sin estado      | Idempotencia, límites y caché en Redis; datos en PostgreSQL; trabajos periódicos usan `FOR UPDATE SKIP LOCKED` (varias instancias sin duplicar)                                                                                                       | Cumple                    |
| II. Hexagonal      | Puertos `PaymentGateway`, `CourseDirectory`, `IdempotencyStore`, `RateLimiter`, `PurchaseRepository`, `CouponRepository`, `EnrollmentRepository`, `Outbox`, `EventPublisher`, `Clock`, `AuditLog`; adaptador real y falso de cada uno que lo necesite | Cumple                    |
| III. Spec primero  | spec → plan → tasks → código                                                                                                                                                                                                                          | Cumple                    |
| IV. Prueba primero | Unit + integración + contrato; tareas ordenan la prueba antes de la implementación                                                                                                                                                                    | Cumple                    |
| V. Contratos       | `openapi.yaml` completo entregado con este plan                                                                                                                                                                                                       | Cumple                    |
| VI. Datos          | Esquema `purchase`, migraciones versionadas, PgBouncer; sin leer esquemas ajenos (el catálogo se consulta por su API pública)                                                                                                                         | Cumple                    |
| VII. Seguridad     | Zod en el borde; rol y correo verificado; webhook autenticado y re-consultado; tokens de pago nunca persistidos ni logueados; límite de tasa                                                                                                          | Cumple                    |
| VIII. UX           | Mensajes en español; la UI es la spec 009                                                                                                                                                                                                             | Cumple (alcance servicio) |
| IX. Observabilidad | Logs JSON con id de petición; `GET /health` con Postgres y Redis                                                                                                                                                                                      | Cumple                    |
| X. Simplicidad     | Sin SDK de Culqi; sin colas externas; relé y reconciliador en proceso; ver R-07                                                                                                                                                                       | Cumple                    |

Re-evaluación tras el diseño: sin violaciones.

## Project Structure

```text
specs/003-compra-inscripcion/{plan,research,data-model,quickstart,tasks}.md, contracts/, checklists/
services/purchase/
├── openapi.yaml  prisma/{schema.prisma,migrations/}  scripts/  tests/{unit,integration}
└── src/
    ├── domain/        pricing.ts coupon.ts enrollment.ts payment.ts errors.ts access-window.ts
    ├── application/   ports/ use-cases/{purchase-course,quote,enroll-free,webhook,reconcile,expire-free,coupons,history,access}.ts
    ├── infrastructure/ config.ts prisma/ redis/ gateway/{culqi,fake} catalog/ outbox/ jobs/
    ├── http/          app.ts routes/ schemas/ middleware/
    ├── container.ts   main.ts
services/catalog/ (cambios): consumidor de `purchase:events`, tabla `catalog.enrollments`,
  `ProjectedEnrollmentChecker`, migración, pruebas
infra/docker-compose.yml, .env.example, docs/adr/ADR-017-*.md
```

**Structure Decision**: misma estructura que `services/catalog`. El relé del outbox se copia y
simplifica (solo filas `event`) en lugar de promoverlo a `shared`, porque depende del cliente Prisma
de cada servicio (DA-P1).

## Decisiones autónomas del plan

- **DA-P1** Relé del outbox duplicado (≈120 líneas) y no compartido: Prisma generado es por servicio.
- **DA-P2** Compra por `courseSlug` (el catálogo expone el detalle por slug); el `courseId` se
  resuelve de la respuesta del catálogo y es lo que viaja en eventos y tablas.
- **DA-P3** El correo del pagador va en el cuerpo (`email`): el JWT no lo trae y la pasarela lo exige.
- **DA-P4** Idempotencia por usuario: `purchase:idem:{userId}:{key}`; así una clave ajena nunca
  revela ni bloquea compras de otro.
- **DA-P5** Rechazo de pago = HTTP 402 `PAYMENT_REJECTED`, también reproducido en repeticiones.
- **DA-P6** Pendiente = HTTP 202 con `status: pending`; el cliente sondea `GET /purchases/{id}`.
- **DA-P7** El webhook no confía en el cuerpo: tras autenticarlo vuelve a consultar el cargo en la pasarela.
- **DA-P8** `FakePaymentGateway` en memoria es solo de pruebas/desarrollo; en producción el arranque
  falla si `PAYMENT_GATEWAY=fake` salvo `ALLOW_FAKE_GATEWAY=true`.
- **DA-P9** Adaptador Culqi con `fetch` y variables `CULQI_SECRET_KEY`, `CULQI_API_URL`; sin
  credenciales reales en el repositorio ni en pruebas (el adaptador se prueba contra un servidor HTTP simulado).

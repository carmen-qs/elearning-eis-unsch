# Implementation Plan: Módulo de Catálogo de Cursos

**Branch**: `002-catalogo-cursos` | **Date**: 2026-11-27 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/002-catalogo-cursos/spec.md`

## Summary

Servicio `services/catalog` sin estado, con arquitectura hexagonal, que ofrece la consulta pública
del catálogo (listado con búsqueda y filtros, detalle con temario, reseñas), la gestión de cursos
por el docente, la autorización por la Dirección y las reseñas de estudiantes inscritos.

La lectura pública es lo crítico y se protege en **dos niveles**: caché Redis cache-aside con claves
versionadas y single-flight (origen) y cabeceras `Cache-Control` públicas para que
Cloudflare las cachee (borde, con purga por URL y `Cache-Tag` opcional). La invalidación, la purga del borde y los eventos
(`course.published`, `course.reviewed`) salen de un **outbox transaccional**. La búsqueda usa
full-text de PostgreSQL en español (`tsvector` + `unaccent` + GIN). Los cambios sensibles de un curso
publicado (precio, modalidad, ventana, porcentaje) se guardan como cambio pendiente hasta que la
Dirección los autoriza (FR-013, opción B). Los datos están en el esquema `catalog` por PgBouncer; las
lecturas públicas van a réplica con respaldo al primario.

La interfaz web (`apps/web`) es una entrega posterior (ver _Assumptions_ de la spec). Los ajustes respecto al pedido original están en `research.md` (⚠) y se resumen en _Decisiones que
se apartan del pedido_.

## Technical Context

**Language/Version**: TypeScript 5.9 estricto, Node.js 22

**Primary Dependencies**: Express 5, Zod 4 (validación), Prisma 7.10.1 con `@prisma/adapter-pg`
(mismas versiones que `auth`), `jose` (vía `auth-guard` de `@eis/shared`), `ioredis` (vía
`@eis/shared`), `pino` (vía `@eis/shared`)

**Storage**: PostgreSQL 16, esquema `catalog` (PgBouncer en modo transacción; réplica de lectura
opcional con respaldo al primario); Redis 7 para caché, candados, versiones y el stream de eventos

**Testing**: Vitest (unitarias de `domain` y `application`, cobertura ≥ 70 %); Supertest con
Testcontainers (PostgreSQL y Redis reales) para integración de cada endpoint, aciertos de caché,
invalidación y estampida; k6 para carga

**Target Platform**: contenedor Linux (Node 22 alpine) detrás de nginx (y Cloudflare); instancias
idénticas sin estado

**Project Type**: web-service (un servicio del monorepo)

**Performance Goals**: SC-001 p95 < 1 s; SC-002 5 000 visitantes simultáneos con p95 < 2 s y < 1 %
de errores; tasa de aciertos de caché > 95 % tras el calentamiento; p95 del origen en acierto
< 50 ms

**Constraints**: ninguna información de negocio en la memoria de la instancia; secretos solo por
variables de entorno; la carga de lectura no debe degradar `auth` ni el resto (SC-003); frescura de
publicación < 5 min (SC-004); respuestas y mensajes en español

**Scale/Scope**: cientos a pocos miles de cursos; picos de miles de lecturas por segundo sobre pocos
cursos; 4 rutas públicas de lectura, 3 de reseñas, 7 de docente, 7 de Dirección; 4 historias de
usuario

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principio          | Cumplimiento                                                                                                                                                                                                  | Estado                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| I. Sin estado      | Caché, versiones, candados y eventos en Redis; datos en PostgreSQL. La coalescencia en proceso es un mapa de promesas efímero, sin estado de negocio                                                          | Cumple                        |
| II. Hexagonal      | `domain` puro; puertos `CourseRepository`, `ReviewRepository`, `CatalogReadModel`, `CatalogCache`, `CdnPurger`, `EventPublisher`, `EnrollmentChecker`, `Clock`, `Outbox`, cada uno con adaptador real y falso | Cumple                        |
| III. Spec primero  | Spec aprobada y clarificada; este plan precede a las tareas y al código                                                                                                                                       | Cumple                        |
| IV. Prueba primero | Vitest ≥ 70 % en `domain` y `application`; Supertest en cada endpoint; el orden de `tasks.md` pondrá cada prueba antes de su implementación                                                                   | Cumple                        |
| V. Contratos       | `services/catalog/openapi.yaml` completo, entregado con este plan, y prueba de contrato con Ajv                                                                                                               | Cumple                        |
| VI. Datos          | Esquema `catalog`, migraciones versionadas, PgBouncer; lecturas públicas por caché y réplica, escrituras al primario                                                                                          | Cumple                        |
| VII. Seguridad     | Zod en toda entrada; consultas parametrizadas (`websearch_to_tsquery`, `Prisma.sql`); rol y propiedad en cada petición; 404 idéntico para no publicado; sin secretos                                          | Cumple                        |
| VIII. UX           | Mensajes y errores en español; la UI web queda fuera de este plan                                                                                                                                             | Cumple (alcance del servicio) |
| IX. Observabilidad | Logs JSON con id de petición, `GET /health` (con comprobación de Postgres y Redis), métrica del retraso del outbox en logs                                                                                    | Cumple                        |
| X. Simplicidad     | Dos piezas más allá de lo mínimo (outbox y caché de borde); justificadas abajo                                                                                                                                | Cumple con justificación      |

**Re-evaluación tras el diseño (Fase 1)**: sin violaciones nuevas. Las decisiones no pedidas
expresamente están justificadas en `research.md` (R-05 outbox, R-08 claim `name`, R-12 temario por
reemplazo).

## Decisiones que se apartan del pedido

| #   | Pedido                                                     | Plan                                                                                                       | Motivo                                                                                          |
| --- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1   | `requireRole` "de `@eis/shared`"                           | Se **promueve** de `services/auth` a `packages/shared` (tarea de cimientos); `auth` lo importa de ahí      | Hoy no está en `shared` (R-07)                                                                  |
| 2   | `stale-while-revalidate=300`                               | `120` por defecto, configurable                                                                            | 60 + 300 = 360 s supera los 300 s de SC-004 (R-01, ADR-015)                                     |
| 3   | Invalidar al "publicar, editar, aprobar u ocultar reseñas" | Reseñas ocultadas, sí; reseñas **creadas o editadas**, no (se ponen al día por TTL ≤ 5 min)                | Si no, un curso popular vaciaría el listado a cada reseña (R-01)                                |
| 4   | Eventos publicados al hacer el cambio                      | Mediante **outbox transaccional**                                                                          | Sin él, un fallo entre commit y `XADD` pierde la invalidación o el evento (R-05)                |
| 5   | "El docente dueño se toma del JWT"                         | El `sub` es el dueño; el **nombre** viaja en un claim `name` nuevo del JWT de `auth` (aprobado) y se copia | El JWT no lleva nombre; evita una llamada síncrona entre servicios (R-08)                       |
| 6   | Purga del borde                                            | **Por URL** por defecto; `Cache-Tag` opcional (`CDN_PURGE_MODE`)                                           | Aprobado: disponible en el plan gratuito; no alcanza todas las combinaciones del listado (R-06) |

## Project Structure

### Documentation (this feature)

```text
specs/002-catalogo-cursos/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── README.md              # enlaza a services/catalog/openapi.yaml y resume rutas y caché
│   └── redis-and-events.md    # claves, outbox, stream catalog:events
├── checklists/requirements.md
└── tasks.md                   # lo genera /speckit-tasks
```

### Source Code (repository root)

```text
services/catalog/
├── openapi.yaml
├── prisma/
│   ├── schema.prisma          # esquema "catalog"
│   └── migrations/            # incluye SQL a mano: unaccent, es_unaccent, trigger, GIN, índices parciales, CHECK
├── scripts/
│   ├── seed-categories.mjs    # lista inicial de categorías
│   └── seed-load-courses.mjs  # cursos publicados para k6 (solo pruebas)
├── src/
│   ├── domain/                # entidades y reglas puras
│   │   ├── course.ts  (estado, transiciones, campos sensibles, completitud)
│   │   ├── submission.ts  review.ts  rating.ts  slug.ts  category.ts
│   │   ├── catalog-query.ts   (consulta canónica y validaciones de filtros)
│   │   └── errors.ts
│   ├── application/
│   │   ├── ports/             # CourseRepository, ReviewRepository, CategoryRepository,
│   │   │                      # CatalogReadModel, CatalogCache, CdnPurger, EventPublisher,
│   │   │                      # EnrollmentChecker, Outbox, Clock, AuditLog, Logger
│   │   └── use-cases/
│   │       ├── public/        # list-courses, get-course, list-reviews, list-categories (cache-aside)
│   │       ├── teacher/       # create-course, update-course, replace-syllabus, submit-course,
│   │       │                  # withdraw-submission, list-my-courses, get-my-course
│   │       ├── director/      # list-submissions, get-course-as-director, approve-submission,
│   │       │                  # reject-submission, manage-category, set-review-visibility
│   │       ├── reviews/       # create-review, update-my-review, get-my-review
│   │       └── cached.ts      # lectura con single-flight, versión y TTL con jitter
│   ├── infrastructure/
│   │   ├── prisma/            # repositorios, ReadExecutor (réplica con respaldo), SQL de búsqueda, client.ts
│   │   ├── redis/             # RedisCatalogCache (versiones, candado Lua), RedisStreamEventPublisher
│   │   ├── outbox/            # PrismaOutbox + OutboxRelay (SKIP LOCKED, reintentos)
│   │   ├── cdn/               # LogCdnPurger, NoopCdnPurger; CloudflareCdnPurger (por URL; por etiqueta opcional) al activar el borde
│   │   ├── enrollment/        # RedisEnrollmentChecker (desarrollo)
│   │   ├── clock/             # SystemClock
│   │   └── config.ts          # variables de entorno validadas con Zod
│   ├── http/
│   │   ├── app.ts  routes/    # public, teacher, director, reviews, categories
│   │   ├── schemas/           # Zod por ruta
│   │   ├── middleware/        # validate, cache-headers (Cache-Control, X-Cache, Cache-Tag opcional), domain-errors
│   │   └── presenters.ts
│   ├── container.ts
│   └── main.ts
├── tests/
│   ├── unit/                  # domain y application con adaptadores falsos
│   ├── integration/           # Supertest + Testcontainers
│   └── support/fakes/
├── Dockerfile  prisma.config.ts  vitest.config.ts  package.json
└── README.md

packages/shared/src/
└── require-role.ts            # promovido desde services/auth (con sus pruebas)

tests/load/
└── catalog-read.js            # k6: lectura del catálogo con tasa de aciertos de caché

infra/docker-compose.yml       # variables del servicio catalog (JWKS, Redis, réplica, TTL, CDN)
.env.example                   # marcadores nuevos
docs/adr/ADR-015-cache-de-dos-niveles-del-catalogo.md
```

**Structure Decision**: el módulo vive íntegro en `services/catalog` con la misma arquitectura
hexagonal y el mismo patrón de pruebas que `services/auth`. `requireRole` se mueve a
`packages/shared` porque ahora lo usan dos servicios, y `auth` y `shared` reciben el claim `name`
(cambio mínimo en el módulo ya fusionado). Los casos de uso públicos comparten un
envoltorio de lectura con caché (`cached.ts`); las cabeceras de caché las pone un middleware, no el
dominio.

## Fases de implementación previstas (insumo para `/speckit-tasks`)

1. **Cimientos**: promover `requireRole`; **claim `name` en el JWT de `auth`** (emisión en login y
   refresh, `AuthContext.name` en `auth-guard`, `token-claims.md`, con su prueba en `auth`); scaffolding (`package.json`, Prisma, config, contenedor,
   `app.ts` con request-id, errores y `/health` con Postgres y Redis); migración inicial con SQL
   a mano; arnés de integración (Testcontainers + PgBouncer opcional); CI.
2. **US1 (P1) lectura pública**: dominio de consulta, `CatalogReadModel` (búsqueda, filtros, orden,
   paginación), `CatalogCache` (versión, single-flight, jitter), cabeceras y `X-Cache`, réplica con
   respaldo; pruebas de aciertos, estampida y Redis caído; semilla de categorías y cursos.
3. **US2 (P2) docente**: crear, editar con bloqueo optimista, temario por reemplazo, validación de
   completitud, enviar y retirar, "mis cursos", cambios sensibles pendientes de un curso publicado.
4. **US3 (P2) Dirección**: bandeja, autorizar y rechazar, categorías, historial y auditoría, outbox y
   relé con invalidación, `CdnPurger` y `course.published`; prueba de frescura de extremo a extremo.
5. **US4 (P3) reseñas**: `EnrollmentChecker`, crear, editar, ocultar y mostrar, valoración atómica,
   `course.reviewed`; prueba de coherencia con reseñas concurrentes.
6. **Pulido**: k6 `catalog-read.js` con tasa de aciertos, Dockerfile y compose, README del servicio,
   prueba de contrato OpenAPI, cobertura, quickstart de punta a punta.

## Complexity Tracking

| Violation                                                         | Why Needed                                                                                    | Simpler Alternative Rejected Because                                                                        |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Caché de dos niveles (Redis y borde) con claves versionadas       | Miles de lecturas simultáneas sobre pocos cursos sin cargar la base de datos (SC-002, SC-003) | Solo Redis aún deja todo el tráfico en el origen; solo borde no protege al origen si el borde falla o purga |
| Outbox transaccional y relé                                       | Que la invalidación, la purga y los eventos no se pierdan (SC-004, notificación futura)       | Publicar tras el commit pierde efectos si el proceso muere; `LISTEN/NOTIFY` no funciona con PgBouncer       |
| Soporte de réplica con respaldo al primario                       | Principio VI exige leer de réplica y caché                                                    | Leer siempre del primario lo incumple; réplica sin respaldo tumba el catálogo si cae                        |
| Migración con SQL a mano (trigger, `tsvector`, índices parciales) | Prisma no modela estos objetos; la búsqueda en español los necesita                           | `ILIKE` no da ranking ni usa índices; un buscador externo añade infraestructura y costo                     |

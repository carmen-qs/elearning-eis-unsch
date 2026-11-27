# Tasks: Módulo de Catálogo de Cursos

**Input**: Documentos de diseño en `/specs/002-catalogo-cursos/` (spec.md, plan.md, research.md, data-model.md, contracts/, quickstart.md), [ADR-015](../../docs/adr/ADR-015-cache-de-dos-niveles-del-catalogo.md) y [ADR-016](../../docs/adr/ADR-016-outbox-transaccional-del-catalogo.md)

**Prerequisites**: plan.md, spec.md (ambos aprobados)

**CI**: el job `test` de `.github/workflows/ci.yml` ejecuta cobertura e integración con `pnpm -r --if-present`; `services/catalog` debe exponer `test:coverage` y `test:integration`.

**Tests**: Obligatorios (constitución, principio IV: prueba primero). En cada fase las pruebas van **antes** de la implementación y MUST fallar antes de implementar. Cobertura mínima de 70 % en `domain` y `application`; cada endpoint con prueba de integración.

**Organization**: Tareas agrupadas por historia de usuario en orden de prioridad: P1 (US1), P2 (US2, US3) y P3 (US4).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: se puede hacer en paralelo (archivos distintos, sin dependencias pendientes)
- **[Story]**: historia de usuario de spec.md (US1…US4)
- Rutas relativas a la raíz del repositorio. `C` = `services/catalog`, `A` = `services/auth`, `SH` = `packages/shared`. Las pruebas viven en `C/tests/{unit,integration}`.
- Glosario: _revisión_ / _envío_ = `submissions`; _cambio pendiente_ = `submissions` con `kind = 'change'`; _reseña_ = `reviews` (ver `data-model.md`).
- Los campos con restricciones se citan como `data-model.md` + `tabla.campo`; las reglas están allí y no se repiten.

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: dependencias, herramientas de prueba y configuración base de `services/catalog`

- [x] T001 Añadir dependencias y scripts a `C/package.json` con las mismas versiones que `A/package.json`: express 5, zod, `@prisma/client`, `@prisma/adapter-pg`, `pg`, prisma 7.10.1, vitest, `@vitest/coverage-v8`, supertest, testcontainers, `@testcontainers/postgresql`, `@testcontainers/redis`, ajv, ajv-formats, yaml y sus `@types`; scripts `build` y `typecheck` con `prisma generate`, `test`, `test:coverage`, `test:integration`, `test:integration:pgbouncer`, `prisma:generate`, `prisma:migrate`; `lint` sobre `src tests`
- [x] T002 [P] Crear `C/vitest.config.ts` con proyectos `unit` e `integration` y umbrales de 70 % (líneas, funciones, ramas y sentencias) solo sobre `src/domain/**` y `src/application/**` (excluye `src/application/ports/**`), de modo que `test:coverage` falle el CI si baja
- [x] T003 [P] Añadir las variables de catalog a `.env.example` (solo marcadores): `DATABASE_URL`, `DIRECT_URL`, `DATABASE_REPLICA_URL`, `REDIS_URL`, `AUTH_JWKS_URL`, `PUBLIC_BASE_URL`, `CACHE_TTL_SECONDS`, `EDGE_MAX_AGE`, `EDGE_S_MAXAGE`, `EDGE_SWR`, `CDN_PURGER` (`log` o `noop`), `CDN_PURGE_MODE`, `ENROLLMENT_CHECKER`, `ALLOW_FAKE_ENROLLMENTS`
- [x] T004 [P] Añadir el paso `pnpm --filter @eis/catalog prisma:generate` al job `test` de `.github/workflows/ci.yml` (el cliente de Prisma está en `.gitignore`)
- [x] T005 [P] Ajustar `C/tsconfig.json` para incluir `tests/` y `C/prisma.config.ts` (migraciones por `DIRECT_URL`, igual que `A/prisma.config.ts`); crear `C/.gitignore` con el cliente generado `src/infrastructure/prisma/generated`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: base común que MUST estar completa antes de cualquier historia: mover `requireRole`, añadir el claim `name`, esquema de datos, outbox, purga del borde y arnés de integración

**⚠️ CRITICAL**: ninguna historia puede empezar hasta terminar esta fase

### Tests first

- [x] T006 [P] Pruebas unitarias de `requireRole` (sin contexto → 401 `UNAUTHORIZED`; rol no permitido → 403 `FORBIDDEN`; rol permitido o varios roles → continúa) en `SH/tests/require-role.test.ts`
- [x] T007 [P] Ampliar `SH/tests/auth-guard.test.ts`: con claim `name` válido, `res.locals.auth.name` lo expone; sin `name` el guard **deja pasar** y `name` es `undefined`; un `name` que no es cadena responde 401 `TOKEN_INVALID`
- [x] T008 [P] Ampliar las pruebas unitarias del servicio de tokens y de los casos de uso: `A/tests/unit/infrastructure/jose-token-service.test.ts` (el JWT firmado incluye `name`), `A/tests/unit/application/login.test.ts` y `A/tests/unit/application/refresh.test.ts` (el nombre del usuario se pasa a `signAccess`; cita `data-model.md` de auth `users.name`)
- [x] T009 [P] Prueba de integración en `A/tests/integration/token-name-claim.test.ts`: el JWT de `POST /login` y de `POST /refresh` lleva `name` igual al de la cuenta, y `token-claims.md` documenta el claim
- [x] T010 [P] Pruebas unitarias de la configuración (variables obligatorias, TTL con jitter acotado a 240–300 s, `CDN_PURGE_MODE` ∈ `url|tag`, `CDN_PURGER` ∈ `log|noop` (el adaptador de Cloudflare queda fuera de esta versión), `ENROLLMENT_CHECKER=fake` en producción exige `ALLOW_FAKE_ENROLLMENTS=true`) en `C/tests/unit/infrastructure/config.test.ts`
- [x] T011 [P] Pruebas unitarias de `ReadExecutor` (réplica por defecto; ante error de conexión o de tiempo reintenta una vez en el primario y abre el interruptor 10 s; sin réplica usa el primario) en `C/tests/unit/infrastructure/read-executor.test.ts`
- [x] T012 [P] Pruebas unitarias del middleware `requireTokenName`: sin `name` en el contexto responde 401 `TOKEN_OUTDATED` con mensaje en español que pide renovar la sesión; con `name` continúa, en `C/tests/unit/http/require-token-name.test.ts`
- [x] T013 [P] Pruebas unitarias del `OutboxRelay` (procesa en orden, marca `processed_at`, reintenta con retroceso exponencial al fallar, no duplica efectos al repetirse, alerta si la fila más antigua supera 60 s) en `C/tests/unit/infrastructure/outbox-relay.test.ts` (cita `data-model.md` `outbox.kind`, `outbox.attempts`, `outbox.available_at`)
- [x] T014 [P] Pruebas unitarias del constructor de URLs de purga y de los purgadores en `C/tests/unit/infrastructure/cdn.test.ts`: modo `url` produce detalle, primera página de reseñas, `/courses`, `?page=2`, `?page=3` y `?category=<slug>` con `PUBLIC_BASE_URL`, en lotes de 30; modo `tag` produce `catalog-list` y `course-<slug>`; `NoopCdnPurger` no hace nada y `LogCdnPurger` registra
- [x] T015 [P] Prueba de integración del outbox con PostgreSQL y Redis reales en `C/tests/integration/outbox.test.ts`: el relé incrementa `courses:list:ver` y `course:{slug}:ver` y publica en `catalog:events`; dos relés a la vez no duplican (`SKIP LOCKED`); filas pendientes tras una caída se procesan al reiniciar; un fallo de Redis reintenta sin perder la fila
- [x] T016 [P] Prueba de integración de `GET /health` en `C/tests/integration/health.test.ts`: 200 con PostgreSQL y Redis disponibles y 503 con `Retry-After` si alguno no responde (constitución, principio IV: cada endpoint con prueba de integración)

### Implementation

- [x] T017 Mover `requireRole` a `SH/src/require-role.ts` (tipo `AuthRole` de `auth-guard.ts`), exportarlo en `SH/src/index.ts`, hacer que `A/src/http/routes/admin.routes.ts` lo importe de `@eis/shared` y eliminar `A/src/http/middleware/require-role.ts` (las pruebas de `roles.test.ts` de auth siguen en verde)
- [x] T018 Añadir `name?: string` a `AuthContext` en `SH/src/auth-guard.ts`: se lee del claim si es cadena, es opcional (los tokens emitidos antes del despliegue no lo traen) y un valor que no sea cadena responde 401 `TOKEN_INVALID`
- [x] T019 Añadir el claim `name` al JWT de `auth`: `name` en `AccessClaims` (`A/src/application/ports/token-service.ts`), firmado en `A/src/infrastructure/security/jose-token-service.ts` y pasado desde `A/src/application/use-cases/login.ts` y `refresh.ts` (cita `data-model.md` de auth `users.name`); actualizar los falsos en `A/tests/support/fakes/` y `specs/001-modulo-autenticacion/contracts/token-claims.md` si hiciera falta
- [x] T020 Definir `C/prisma/schema.prisma` (esquema `catalog`, `@@schema("catalog")`) con `categories`, `courses`, `sections`, `lessons`, `submissions`, `reviews`, `audit_log` y `outbox` según `data-model.md`, citando: `courses.slug`, `courses.title`, `courses.description`, `courses.status`, `courses.modality`, `courses.price_cents`, `courses.access_start`, `courses.access_end`, `courses.min_progress_pct`, `courses.duration_seconds`, `courses.rating_sum`, `courses.rating_count`, `courses.rating_avg` (solo lectura), `courses.search_vector` (`Unsupported`), `courses.version`, `courses.rejection_reason`, `courses.teacher_name`, `courses.teacher_id`, `courses.category_id`, `categories.slug`, `categories.name`, `categories.description`, `sections.title`, `lessons.title`, `reviews.student_id`, `reviews.author_name`, `audit_log.request_id`, `sections.position`, `lessons.duration_seconds`, `lessons.position`, `submissions.kind`, `submissions.status`, `submissions.proposed`, `submissions.reason`, `reviews.rating`, `reviews.comment`, `reviews.hidden_reason`, `audit_log.action`, `outbox.kind`; y generar la migración inicial en `C/prisma/migrations/`
- [x] T021 Completar a mano la migración (SQL) en `C/prisma/migrations/<fecha>_init/migration.sql`: `CREATE EXTENSION IF NOT EXISTS unaccent`, configuración `catalog.es_unaccent` (copia de `spanish` con `unaccent` antes de `spanish_stem`), trigger que mantiene `courses.search_vector` (pesos A título, B categoría y docente, C descripción) y toca los cursos al renombrar su categoría, columna generada `courses.rating_avg`, índices parciales de `status = 'published'` y GIN de `data-model.md`, `CHECK` de coherencia modalidad/precio/ventana solo si `status <> 'draft'`, índice único parcial de `submissions` con `status = 'pending'`, únicos deferrables de `sections.position` y `lessons.position`, único `(course_id, student_id)` y `CHECK` de `reviews.rating` y `reviews.comment` (cita `data-model.md` `courses.price_cents`, `courses.min_progress_pct`, `reviews.rating`, `reviews.comment`, `reviews.hidden_reason`)
- [x] T022 [P] Implementar la configuración validada con Zod en `C/src/infrastructure/config.ts` (pasa las pruebas de T010)
- [x] T023 Implementar el cliente Prisma con `write` (primario) y `read` (réplica si hay `DATABASE_REPLICA_URL`) y el `ReadExecutor` con respaldo al primario en `C/src/infrastructure/prisma/client.ts` y `read-executor.ts` (pasa T011)
- [x] T024 [P] Definir los puertos en `C/src/application/ports/*.ts`: `Clock`, `Logger`, `AuditLog`, `Outbox`, `CacheInvalidator`, `CdnPurger`, `EventPublisher`; crear `SystemClock` en `C/src/infrastructure/clock/system-clock.ts`
- [x] T025 [P] Crear adaptadores falsos en memoria de cada puerto en `C/tests/support/fakes/*.ts` (incluye `FakeClock`, `FakeOutbox`, `FakeCdnPurger`, `FakeEventPublisher`, `FakeCacheInvalidator`)
- [x] T026 [P] Implementar el middleware de validación Zod (`validate({ params, query, body })` y `validated()`), el mapeo de errores de dominio y `requireTokenName` en `C/src/http/middleware/{validate,domain-errors,require-token-name}.ts` (pasa T012)
- [x] T027 [P] Implementar `RedisCacheInvalidator` (`INCR` de `courses:list:ver`, `course:{slug}:ver` y `catalog:categories:ver`) y `RedisStreamEventPublisher` (`XADD catalog:events MAXLEN ~ 10000` con `type`, `occurredAt`, `requestId`, `payload`) en `C/src/infrastructure/redis/`
- [x] T028 [P] Implementar el constructor de URLs de purga y `NoopCdnPurger`, `LogCdnPurger` en `C/src/infrastructure/cdn/` (pasa T014)
- [x] T029 Implementar `PrismaOutbox` y `OutboxRelay` (`FOR UPDATE SKIP LOCKED` dentro de una transacción, retroceso exponencial, tarea de retención de 7 días, arranque y parada ordenada) en `C/src/infrastructure/outbox/` (pasa T013 y T015; depende de T020, T023, T027, T028)
- [x] T030 Crear la composición de la aplicación: `C/src/container.ts`, `C/src/http/app.ts` (id de petición, `express.json` con límite, manejo de errores, `GET /health` que comprueba PostgreSQL y Redis) y `C/src/main.ts` (elige el `CdnPurger` según `CDN_PURGER` y `CDN_PURGE_MODE`, arranca el relé, registra en el log cada purga y el retraso del outbox, y cierra ordenadamente)
- [x] T031 Crear el arnés de integración (Testcontainers de PostgreSQL y Redis, `prisma migrate deploy`, app con adaptadores reales, claves RS256 de prueba y JWKS local, `TEST_PGBOUNCER=1` opcional, helpers para crear docente, estudiante y Dirección con JWT, helper `seedPublishedCourse` que inserta cursos publicados con temario y reseñas por SQL, limpieza entre pruebas) en `C/tests/integration/helpers/harness.ts` (depende de T020 y T030)
- [x] T032 [P] Crear `C/scripts/seed-categories.mjs` con la lista inicial de categorías de la Escuela (idempotente) y documentar su uso en `C/README.md`
- [x] T033 [P] Crear `C/Dockerfile` (mismo patrón que `A/Dockerfile`, con `prisma generate`) y añadir el servicio `catalog` a `infra/docker-compose.yml` con `AUTH_JWKS_URL`, Redis, `DATABASE_REPLICA_URL`, TTL, borde y purga (sin valores por defecto para secretos)

**Checkpoint**: base lista; las historias pueden empezar

---

## Phase 3: User Story 1 - Explorar, buscar y filtrar el catálogo y ver el detalle (Priority: P1) 🎯 MVP

**Goal**: cualquier visitante, sin sesión, lista, busca y filtra cursos publicados y abre el detalle con su temario, con respuestas rápidas aunque miles lo hagan a la vez (FR-001…FR-009, FR-027).

**Independent Test**: con cursos publicados sembrados directamente en la base, un visitante sin token lista y filtra, busca "base de datos" sin tildes ni mayúsculas, abre el detalle y comprueba `X-Cache: MISS` y luego `HIT`; un borrador no se ve ni por su slug.

### Tests for User Story 1 (write first; MUST fail)

- [x] T034 [P] [US1] Pruebas unitarias de `catalog-query` (rangos de `minPrice`/`maxPrice`, `minRating` 1–5, `pageSize` ≤ 50 por defecto 12, `page` ≤ 200, `q` ≤ 100 caracteres, orden `relevance` solo con `q`; mensajes en español; consulta canónica estable ante el orden de parámetros y los valores por defecto) en `C/tests/unit/domain/catalog-query.test.ts`
- [x] T035 [P] [US1] Pruebas unitarias de la ventana de acceso (`upcoming`, `open`, `closed`; cita `data-model.md` `courses.access_start`, `courses.access_end`) y de la presentación de la valoración (un decimal; `null` si no hay reseñas; cita `data-model.md` `courses.rating_sum`, `courses.rating_count`) en `C/tests/unit/domain/access-window-and-rating.test.ts`
- [x] T036 [P] [US1] Pruebas unitarias de la lectura con caché (acierto, fallo con single-flight, versión en la clave, TTL con jitter entre 240 y 300 s, coalescencia en proceso, Redis caído → lee la base de datos, caché negativa de 15 s) en `C/tests/unit/application/cached.test.ts`
- [x] T037 [P] [US1] Pruebas unitarias de `list-courses`, `get-course` (404 idéntico para borrador, en revisión, rechazado e inexistente), `list-reviews` y `list-categories` con adaptadores falsos en `C/tests/unit/application/public-use-cases.test.ts`
- [x] T038 [P] [US1] Pruebas unitarias del middleware de cabeceras (`Cache-Control` público configurable, `404` con `s-maxage=15`, `no-store` en errores y en rutas autenticadas, `Vary: Authorization`, `Cache-Tag` solo con `CDN_PURGE_MODE=tag`) en `C/tests/unit/http/cache-headers.test.ts`
- [x] T039 [P] [US1] Prueba de integración del modelo de lectura en `C/tests/integration/catalog-read-model.test.ts`: búsqueda sin tildes ni mayúsculas en título, descripción, categoría y docente; filtros combinados con Y; orden por relevancia, novedad, valoración y precio; total y paginación; cursos sin reseñas fuera del filtro de valoración; ventana vencida fuera del listado pero accesible por detalle; el uso del índice GIN con `EXPLAIN`; textos con comillas, `&`, `:*`, `\` y `'; DROP TABLE` se tratan como texto sin error ni inyección
- [x] T040 [P] [US1] Prueba de integración de las rutas públicas en `C/tests/integration/public-routes.test.ts`: `GET /courses`, `/courses/{slug}`, `/courses/{slug}/reviews`, `/categories`; `X-Cache: MISS` y luego `HIT`; cabeceras de caché; 400 en español con parámetros inválidos; ningún curso no publicado visible (SC-005); catálogo vacío devuelve lista vacía
- [x] T041 [P] [US1] Prueba de integración de estampida en `C/tests/integration/stampede.test.ts`: 200 peticiones simultáneas al mismo detalle recién invalidado ejecutan **una** consulta a la base de datos (espía sobre el modelo de lectura) y todas reciben 200
- [x] T042 [P] [US1] Prueba de integración de resiliencia en `C/tests/integration/read-resilience.test.ts`: con Redis detenido las rutas públicas responden 200 con `X-Cache: MISS`; con `DATABASE_REPLICA_URL` apuntando a un puerto sin servicio responden 200 desde el primario

### Implementation for User Story 1

- [x] T043 [P] [US1] Implementar `catalog-query.ts` (validación y consulta canónica) en `C/src/domain/`
- [x] T044 [P] [US1] Implementar `access-window.ts` y `rating.ts` en `C/src/domain/` y los errores de dominio en `C/src/domain/errors.ts`
- [x] T045 [P] [US1] Definir los puertos `CatalogReadModel` (listado, detalle, reseñas y categorías) y `CatalogCache` (get/set versionado, candado) en `C/src/application/ports/`
- [x] T046 [US1] Implementar `PrismaCatalogReadModel` en `C/src/infrastructure/prisma/catalog-read-model.ts`: SQL parametrizado con `Prisma.sql` y `websearch_to_tsquery('catalog.es_unaccent', …)`, filtros, orden, `COUNT(*) OVER()`, solo `status = 'published'`, ventana vigente en el listado, lecturas por `ReadExecutor` (pasa T039; depende de T023)
- [x] T047 [P] [US1] Implementar `RedisCatalogCache` (lectura de versión y valor, escritura con `EX` y jitter hacia abajo, candado `SET NX PX 5000` y liberación por script Lua) en `C/src/infrastructure/redis/catalog-cache.ts`
- [x] T048 [US1] Implementar la lectura con caché (versión, single-flight, sondeo cada 25 ms hasta 2 s, coalescencia en proceso, falla abierta) en `C/src/application/use-cases/cached.ts` (pasa T036 y T041)
- [x] T049 [US1] Implementar `list-courses`, `get-course`, `list-reviews` y `list-categories` en `C/src/application/use-cases/public/` (pasa T037)
- [x] T050 [P] [US1] Esquemas Zod de las rutas públicas en `C/src/http/schemas/public.ts`
- [x] T051 [P] [US1] Implementar el middleware de cabeceras de caché en `C/src/http/middleware/cache-headers.ts` (pasa T038)
- [x] T052 [US1] Implementar `C/src/http/routes/public.routes.ts` y `C/src/http/presenters.ts`, y montarlos en `C/src/http/app.ts` sin `auth-guard` (pasa T040 y T042)
- [x] T053 [P] [US1] Crear `C/scripts/seed-load-courses.mjs`: inserta N cursos publicados con temario y reseñas de prueba (solo entornos de prueba; usa `DIRECT_URL`)

**Checkpoint**: la consulta pública funciona y es demostrable de forma independiente (MVP)

---

## Phase 4: User Story 2 - El docente crea y edita sus cursos y los envía a revisión (Priority: P2)

**Goal**: el docente crea cursos en borrador con temario, precio y modalidad, los edita, los envía a revisión o los retira, y edita cursos publicados con la regla de FR-013 (opción B).

**Independent Test**: como docente, crear un curso con dos secciones y tres clases, editarlo, enviarlo; comprobar que no aparece en el catálogo público, que otro docente no lo ve ni lo modifica y que un curso incompleto no se envía. Sobre un curso publicado (sembrado), cambiar el título se ve en el catálogo y cambiar el precio queda como cambio pendiente sin alterar el precio vigente.

### Tests for User Story 2 (write first; MUST fail)

- [x] T054 [P] [US2] Pruebas unitarias del dominio del curso (transiciones permitidas, `in_review` inmutable, campos sensibles frente a inmediatos, validación de precio y ventana, completitud para enviar con la lista de lo que falta; cita `data-model.md` `courses.status`, `courses.modality`, `courses.price_cents`, `courses.access_start`, `courses.access_end`, `courses.min_progress_pct`) en `C/tests/unit/domain/course.test.ts`
- [x] T055 [P] [US2] Pruebas unitarias de `slug` (título + 6 caracteres aleatorios, solo `a-z0-9-`, inmutable; cita `data-model.md` `courses.slug`) y de `submission` (una sola pendiente, estados; cita `data-model.md` `submissions.status`, `submissions.kind`) en `C/tests/unit/domain/slug-and-submission.test.ts`
- [x] T056 [P] [US2] Pruebas unitarias de `create-course` (el docente es el `sub`, nunca el cuerpo; `teacher_name` sale del claim `name`; borrador) y de `update-course` (borrador y rechazado aplican todo; publicado aplica lo inmediato y crea `submission(change)` con lo sensible; `in_review` → `COURSE_LOCKED`; versión vieja → `EDIT_CONFLICT`; otro cambio pendiente → `CHANGE_ALREADY_PENDING`; ajeno → 404; escribe auditoría y outbox) en `C/tests/unit/application/teacher-course.test.ts`
- [x] T057 [P] [US2] Pruebas unitarias de `replace-syllabus` (reordena, recalcula `duration_seconds` y `lesson_count`, conserva ids, rechaza borrar clases de un curso publicado con inscritos con `SYLLABUS_HAS_ENROLLMENTS`; cita `data-model.md` `lessons.duration_seconds`, `courses.lesson_count`, `sections.position`, `lessons.position`) en `C/tests/unit/application/replace-syllabus.test.ts`
- [x] T058 [P] [US2] Pruebas unitarias de `submit-course` (incompleto → `COURSE_INCOMPLETE` con `details`; `draft` y `rejected` → `in_review`; estado inválido → `INVALID_STATE`), `withdraw-submission` (`in_review` → `draft`; cambio pendiente descartado), `list-my-courses` y `get-my-course` (motivo de rechazo, cambio pendiente y `lastChangeDecision` con el motivo del último cambio rechazado, derivada de `submissions`, visibles; cita `data-model.md` `courses.rejection_reason`, `submissions.reason`) en `C/tests/unit/application/submit-withdraw-list.test.ts`
- [x] T059 [P] [US2] Prueba de integración de repositorios en `C/tests/integration/course-repository.test.ts`: bloqueo optimista (0 filas → conflicto), reordenar secciones y clases en una transacción con únicos deferrables, una sola `submission` pendiente por curso (índice parcial), auditoría y filas de outbox escritas en la misma transacción
- [x] T060 [P] [US2] Prueba de integración de las rutas del docente en `C/tests/integration/teacher-routes.test.ts`: roles (estudiante 403, otro docente 404, sin correo verificado 403 `EMAIL_NOT_VERIFIED`, token sin `name` 401 `TOKEN_OUTDATED`), `POST`/`GET /teacher/courses`, `GET`/`PATCH /teacher/courses/{id}`, `PUT …/syllabus`, `POST …/submit` y `…/withdraw`; un `status` en el cuerpo de `PATCH` se rechaza (el docente no puede publicar su curso, SC-006); "mis cursos" solo propios, un borrador no aparece en el catálogo público, edición de un curso publicado: título inmediato (`MISS` con el título nuevo) y precio pendiente (el público conserva el vigente; tras rechazarlo, el docente ve `lastChangeDecision` con el motivo)

### Implementation for User Story 2

- [x] T061 [P] [US2] Implementar `course.ts` (estados, transiciones, campos sensibles, completitud) y `slug.ts` en `C/src/domain/` (cita `data-model.md` `courses.status`, `courses.version`)
- [x] T062 [P] [US2] Implementar `submission.ts` en `C/src/domain/` (cita `data-model.md` `submissions.status`, `submissions.proposed`)
- [x] T063 [P] [US2] Definir los puertos `CourseRepository`, `CategoryRepository` (lectura) y `EnrollmentChecker` (`isEnrolled`, `hasEnrollments`) en `C/src/application/ports/`
- [x] T064 [US2] Implementar `PrismaCourseRepository` (crear, `UPDATE … WHERE version = $n`, reemplazo de temario con recálculo de duración, listados de "mis cursos" desde el primario con cursor) y `PrismaAuditLog` en `C/src/infrastructure/prisma/`, más la lectura de `PrismaCategoryRepository` (existencia de la categoría) y la creación y retirada de `submissions` dentro de la misma transacción del curso (pasa T059; cita `data-model.md` `audit_log.action`)
- [x] T065 [P] [US2] Implementar `RedisEnrollmentChecker` (conjuntos `catalog:dev:enrolled:{courseId}`, solo desarrollo) en `C/src/infrastructure/enrollment/` y el script `C/scripts/dev-enroll.mjs` para rellenarlo; el arranque en producción con adaptador falso exige `ALLOW_FAKE_ENROLLMENTS=true`
- [x] T066 [US2] Implementar los casos de uso `create-course`, `update-course`, `replace-syllabus`, `submit-course`, `withdraw-submission`, `list-my-courses` y `get-my-course` en `C/src/application/use-cases/teacher/` (cada escritura inserta auditoría y filas de outbox en la misma transacción; pasa T056–T058)
- [x] T067 [P] [US2] Esquemas Zod de las rutas del docente en `C/src/http/schemas/teacher.ts`
- [x] T068 [US2] Implementar `C/src/http/routes/teacher.routes.ts` con `createAuthGuard` (`remoteJwks(AUTH_JWKS_URL)`), `requireRole('teacher')`, `requireVerifiedEmail` y `requireTokenName` en las escrituras, y `private, no-store`; montarlo en `C/src/http/app.ts` (pasa T060)

**Checkpoint**: US1 y US2 funcionan de forma independiente

---

## Phase 5: User Story 3 - La Dirección autoriza o rechaza los cursos en revisión (Priority: P2)

**Goal**: la Dirección revisa los envíos, autoriza (publica o aplica el cambio pendiente) o rechaza con motivo, administra las categorías, y el catálogo refleja la decisión en menos de 5 minutos.

**Independent Test**: con un curso en revisión, la Dirección lo autoriza y aparece en el catálogo (y el detalle pasa de 404 a 200); con otro lo rechaza con motivo y el docente lo ve; un cambio de precio pendiente se aplica solo al autorizarlo; un docente no puede autorizar ni su propio curso.

### Tests for User Story 3 (write first; MUST fail)

- [x] T069 [P] [US3] Pruebas unitarias de `approve-submission` (`initial` → `published` con `published_at`, quién y cuándo, evento `course.published` y orden de invalidación en el outbox con `categorySlug` en el payload; `change` aplica `proposed` sobre los valores vigentes; envío no pendiente → `INVALID_STATE`; cita `data-model.md` `courses.published_at`, `submissions.decided_by`, `submissions.decided_at`) en `C/tests/unit/application/approve-submission.test.ts`
- [x] T070 [P] [US3] Pruebas unitarias de `reject-submission` (motivo vacío → validación; `initial` → `rejected` con `courses.rejection_reason`; `change` rechazado conserva los valores anteriores; historial y auditoría; cita `data-model.md` `submissions.reason`, `courses.rejection_reason`), `list-submissions` (más antiguos primero) y `get-course-as-director` en `C/tests/unit/application/reject-and-list.test.ts`
- [x] T071 [P] [US3] Pruebas unitarias de `manage-category` (nombre único, slug derivado, invalida categorías y listado; cita `data-model.md` `categories.name`, `categories.slug`) en `C/tests/unit/application/manage-category.test.ts`
- [x] T072 [P] [US3] Prueba de integración del flujo de publicación en `C/tests/integration/publication-flow.test.ts`: enviar → el detalle público es 404 → autorizar → el relé invalida y el detalle y el listado muestran el curso en segundos (SC-004) → `course.published` en `catalog:events` → el purgador falso recibió las URLs; un cambio de precio queda pendiente y solo cambia el vigente al autorizar; con el relé detenido las filas esperan y se procesan al reiniciarlo
- [x] T073 [P] [US3] Prueba de integración de las rutas de la Dirección en `C/tests/integration/director-routes.test.ts`: bandeja con filtro por estado y cursor, docente o estudiante → 403 (incluido el autor del curso), autorizar o rechazar dos veces → 409 `INVALID_STATE`, rechazo sin motivo → 400, historial en `get-course-as-director`, `POST`/`PUT /categories` (nombre repetido → 409; 403 a otros roles)

### Implementation for User Story 3

- [x] T074 [US3] Implementar `approve-submission` y `reject-submission` en `C/src/application/use-cases/director/` (transacción con `FOR UPDATE` sobre envío y curso; aplica `proposed`; auditoría con valor anterior y nuevo; filas de outbox `cache` (con `categorySlug`) y `event`; pasa T069 y T070)
- [x] T075 [P] [US3] Implementar `list-submissions`, `get-course-as-director` y `manage-category` en `C/src/application/use-cases/director/`
- [x] T076 [US3] Ampliar `PrismaCourseRepository` y ampliar `PrismaCategoryRepository` con escritura y crear `PrismaSubmissionRepository` (bandeja con cursor, historial) en `C/src/infrastructure/prisma/` (cita `data-model.md` `submissions.submitted_at`, `categories.slug`)
- [x] T077 [P] [US3] Esquemas Zod de las rutas de la Dirección y de categorías en `C/src/http/schemas/director.ts`
- [x] T078 [US3] Implementar `C/src/http/routes/director.routes.ts` y las rutas `POST`/`PUT /categories` con `requireRole('director')` y `requireVerifiedEmail`; montarlos en `C/src/http/app.ts` (pasa T073)

**Checkpoint**: el flujo borrador → revisión → publicado → visible en el catálogo funciona de extremo a extremo

---

## Phase 6: User Story 4 - Reseñas y valoración de los estudiantes inscritos (Priority: P3)

**Goal**: el estudiante inscrito deja una reseña por curso y puede editarla; la valoración promedio se mantiene exacta; la Dirección puede ocultar una reseña con motivo.

**Independent Test**: con un estudiante inscrito y otro no, dejar una reseña, editarla, intentar una segunda (409) y comprobar que el no inscrito es rechazado; la Dirección oculta la reseña y el promedio la excluye.

### Tests for User Story 4 (write first; MUST fail)

- [ ] T079 [P] [US4] Pruebas unitarias del dominio de reseñas (valoración entera 1–5, comentario 1–2 000 caracteres no vacío, cálculo del delta de `rating_sum` y `rating_count` al crear, editar, ocultar y mostrar; cita `data-model.md` `reviews.rating`, `reviews.comment`, `reviews.hidden_reason`, `courses.rating_sum`, `courses.rating_count`) en `C/tests/unit/domain/review.test.ts`
- [ ] T080 [P] [US4] Pruebas unitarias de `create-review` (no inscrito → `NOT_ENROLLED`; curso no publicado → 404; segunda reseña → `REVIEW_EXISTS`; `author_name` del claim `name`; outbox con `course.reviewed` y **sin** invalidar el listado), `update-my-review` (marca `reviews.edited_at` según `data-model.md`; el promedio sustituye la valoración anterior) y `get-my-review` en `C/tests/unit/application/review-use-cases.test.ts`
- [ ] T081 [P] [US4] Pruebas unitarias de `set-review-visibility` (motivo obligatorio al ocultar, solo Dirección, queda quién y cuándo, **sí** invalida listado y detalle, evento `course.reviewed` con `hidden` o `shown`) en `C/tests/unit/application/set-review-visibility.test.ts`
- [ ] T082 [P] [US4] Prueba de integración de coherencia en `C/tests/integration/review-rating.test.ts`: 50 reseñas simultáneas de estudiantes distintos más ediciones y ocultamientos dejan `courses.rating_sum` y `courses.rating_count` iguales al agregado de `reviews` visibles, y `rating_avg` correcto
- [ ] T083 [P] [US4] Prueba de integración de las rutas de reseñas en `C/tests/integration/review-routes.test.ts`: `POST` 201, duplicado 409, no inscrito 403 `NOT_ENROLLED`, sin sesión 401, token sin `name` 401 `TOKEN_OUTDATED`, valoración o comentario inválidos 400 en español, `PATCH …/reviews/me` y `GET …/reviews/me` (incluye reseña oculta con su estado), `PUT /reviews/{id}/visibility` (docente o estudiante 403), reseñas ocultas fuera de `GET …/reviews`, y crear una reseña no cambia `courses:list:ver` mientras ocultarla sí

### Implementation for User Story 4

- [ ] T084 [P] [US4] Implementar `review.ts` en `C/src/domain/` (validación y delta de valoración; cita `data-model.md` `reviews.rating`, `reviews.comment`)
- [ ] T085 [P] [US4] Definir el puerto `ReviewRepository` en `C/src/application/ports/`
- [ ] T086 [US4] Implementar `PrismaReviewRepository` en `C/src/infrastructure/prisma/review-repository.ts`: inserta, edita y oculta la reseña y ajusta `rating_sum` y `rating_count` con `UPDATE … SET x = x + $delta` en la misma transacción, con auditoría y filas de outbox (pasa T082; cita `data-model.md` `courses.rating_sum`, `courses.rating_count`, `reviews.hidden_at`, `reviews.hidden_by`)
- [ ] T087 [US4] Implementar `create-review`, `update-my-review`, `get-my-review` en `C/src/application/use-cases/reviews/` y `set-review-visibility` en `C/src/application/use-cases/director/` (pasa T080 y T081)
- [ ] T088 [P] [US4] Esquemas Zod de reseñas en `C/src/http/schemas/reviews.ts`
- [ ] T089 [US4] Implementar `C/src/http/routes/reviews.routes.ts` (`requireRole('student')`, `requireVerifiedEmail`, `requireTokenName`) y la ruta `PUT /reviews/{reviewId}/visibility` (Dirección) y montarlos en `C/src/http/app.ts` (pasa T083)

**Checkpoint**: las cuatro historias funcionan de forma independiente

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: contrato, documentación, contenedor, cobertura y verificación final

- [ ] T090 [P] Prueba de contrato en `C/tests/integration/openapi-contract.test.ts` (mismo patrón que `A/tests/integration/openapi-contract.test.ts`): cada ruta registrada en Express está en `C/openapi.yaml` y cada respuesta real de las rutas de las cuatro historias cumple su esquema con Ajv
- [ ] T091 [P] Prueba de mensajes en `C/tests/integration/spanish-messages.test.ts`: provoca cada código de `Error.code` de `C/openapi.yaml` (400, 401, 403, 404, 409, 422, 503) y comprueba que `error.message` está en español (FR-029, SC-011)
- [ ] T092 [P] Escribir `C/README.md` (variables de entorno, caché y cabeceras, purga por URL y por etiqueta, regla de borde de Cloudflare con URLs canónicas, siembra de categorías y de cursos de carga, inscripciones de desarrollo) y enlazar el servicio desde `infra/README.md`
- [ ] T093 [P] Escribir el escenario k6 `tests/load/catalog-read.js`: fases `normal` (carga baja) y `peak` (5 000 visitantes virtuales) sobre listado con búsqueda y filtros y detalle de cursos sembrados; métricas `cache_hit_rate` (proporción de `X-Cache: HIT`) y `edge_cacheable` (`Cache-Control` público); umbrales: p95 < 1 s en `normal`, p95 < 2 s y < 1 % de errores en `peak`, `cache_hit_rate > 0.95` tras el calentamiento; un escenario adicional `auth_probe` hace `POST /api/auth/login` a baja tasa con cuentas sembradas por `A/scripts/seed-load-users.mjs` durante la fase `peak` con umbral p95 < 1 s (SC-003: el pico del catálogo no degrada el inicio de sesión); documentarlo en `tests/load/README.md`
- [ ] T094 Verificar el rendimiento de la ruta de lectura en el origen sin Redis ni borde (`EXPLAIN (ANALYZE)` de las consultas de T046 con 5 000 cursos sembrados): la búsqueda usa el índice GIN y los filtros usan los índices parciales; registrar el resultado en `specs/002-catalogo-cursos/research.md` (R-04)
- [ ] T095 Ejecutar `pnpm lint`, `pnpm typecheck`, `pnpm --filter @eis/catalog test:coverage` (≥ 70 % en domain y application), `pnpm --filter @eis/shared test:coverage`, `pnpm --filter @eis/auth test:coverage`, `pnpm -r --if-present run test:integration` y `pnpm --filter @eis/catalog test:integration:pgbouncer`; corregir lo que falle
- [ ] T096 Recorrer `specs/002-catalogo-cursos/quickstart.md` de punta a punta con catalog y auth levantados en contenedores (`pnpm infra:apps:up`) y ajustar el quickstart a lo observado
- [ ] T097 [P] Marcar con `[x]` las tareas completadas de este archivo y confirmar en la PR que cada cambio de API actualizó `C/openapi.yaml` (constitución, flujo de desarrollo)
- [ ] T098 **Final**: con la infraestructura, auth y catalog en contenedores y `seed-load-courses.mjs` aplicado, ejecutar `k6 run -e BASE_URL=http://localhost:8080/api/catalog tests/load/catalog-read.js` y comprobar `cache_hit_rate > 0.95`, los umbrales de SC-001 y SC-002 y el de `auth_probe` (SC-003); registrar la tasa de aciertos, los p95, el hardware y las réplicas usadas en `tests/load/README.md` (sección "Medición de referencia: catálogo") y en `specs/002-catalogo-cursos/quickstart.md`. Si la tasa no llega al 95 %, diagnosticar con `X-Cache` antes de cerrar (claves mal canonizadas, TTL, invalidaciones excesivas)

### Notas de pulido (hallazgos LOW del análisis; sin tarea propia)

- FR-025 dice "máximo de longitud": el valor es 2 000 caracteres (`reviews.comment`, _Assumptions_ de la spec); conviene citarlo en FR-025 en una próxima revisión de la spec.
- Las pruebas de integración se escriben antes y fallan por falta de código; solo se pueden **ejecutar** tras el arnés (T031), igual que en `auth`.
- FR-031 acepta el rol del token (hasta 15 min de antigüedad) para docente y Dirección: **riesgo aceptado** y registrado en `research.md` R-07; releerlo rompería el aislamiento de datos entre servicios.
- `plan.md` cuenta 17 rutas de `openapi.yaml`; las operaciones HTTP son 25 (una ruta puede tener varios métodos).
- `CloudflareCdnPurger` y la regla de borde se documentan en el quickstart (sección 6) pero no se construyen en esta versión.
- SC-008 y SC-009 se miden con la interfaz web (entrega posterior); aquí solo se garantiza que las operaciones existen.
- Aumentar la espera de Postgres (`waitForPostgres`, hoy 30 s) en los arneses de integración de `auth` (`A/tests/integration/helpers/harness.ts`) y de `catalog` (`C/tests/integration/helpers/harness.ts`) y hacerla configurable por variable de entorno (p. ej. `TEST_PG_WAIT_MS`, por defecto 90 s): el contenedor falló al arrancar (`ECONNREFUSED`) en ejecuciones largas o con muchos contenedores a la vez.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sin dependencias.
- **Foundational (Phase 2)**: depende de Setup y **bloquea** todas las historias. Dentro de la fase: pruebas T006–T016 primero; T017–T019 (shared y auth) son independientes del esquema; T020 → T021 → T029 → T030 → T031.
- **US1 (Phase 3, P1)**: depende de Foundational. Es el MVP.
- **US2 (Phase 4, P2)**: depende de Foundational. No depende de US1 para sus pruebas (siembra cursos publicados en la base); su resultado se ve en la ruta pública de US1.
- **US3 (Phase 5, P2)**: depende de Foundational y de US2 (necesita cursos en revisión y `CourseRepository`).
- **US4 (Phase 6, P3)**: depende de Foundational y de que exista un curso publicado (siembra o US3); reutiliza `EnrollmentChecker` de US2 (T063, T065).
- **Polish (Phase 7)**: depende de las historias que se entreguen. T098 es la última tarea.

### Within Each User Story

- Las pruebas se escriben primero y deben fallar antes de implementar.
- Dominio → puertos → repositorios y adaptadores → casos de uso → esquemas → rutas.
- Las tareas que tocan `C/src/http/app.ts`, `C/src/container.ts` o `PrismaCourseRepository` se hacen en serie.

### Parallel Opportunities

- Setup: T002–T005.
- Foundational: pruebas T006–T016 en paralelo; T017–T019 en paralelo con T020–T021; T022, T024–T028, T032, T033 en paralelo.
- US1: todas las pruebas T034–T042 en paralelo; T043–T045, T047, T050, T051, T053 en paralelo.
- US2: pruebas T054–T060 en paralelo; T061–T063, T065, T067 en paralelo.
- US3: pruebas T069–T073 en paralelo; T075 y T077 en paralelo.
- US4: pruebas T079–T083 en paralelo; T084, T085, T088 en paralelo.
- Con varios desarrolladores, tras Foundational: A toma US1, B toma US2 y, cuando B termine, US3; C prepara US4 y el k6.

### Parallel Example: User Story 1

```text
# Pruebas de US1 a la vez:
T034 catalog-query · T035 access-window-and-rating · T036 cached · T037 public-use-cases
T038 cache-headers · T039 catalog-read-model · T040 public-routes · T041 stampede · T042 read-resilience

# Luego, en paralelo: T043 catalog-query.ts · T044 access-window.ts y rating.ts · T045 puertos
# · T047 RedisCatalogCache · T050 schemas · T051 cache-headers · T053 seed-load-courses
```

---

## Implementation Strategy

### MVP First (US1)

1. Setup (Phase 1) y Foundational (Phase 2), con `requireRole` en shared y el claim `name` ya integrados.
2. US1 (Phase 3). **Detenerse y validar**: la consulta pública, las cabeceras y `X-Cache` con cursos sembrados.
3. Es desplegable como solo lectura aunque aún no se creen cursos por la API.

### Incremental Delivery

1. Foundational → US1 (MVP de lectura) → demo.
2. US2 → los docentes crean cursos; US3 → la Dirección los publica y el catálogo se llena por la API.
3. US4 → reseñas y valoración.
4. Polish → contrato, cobertura, PgBouncer, quickstart y verificación con k6 (T098).

### Notas

- `[P]` solo cuando los archivos son distintos y no hay dependencias pendientes.
- Un commit por fase (o por grupo lógico), en inglés y con Conventional Commits `tipo(scope): descripción`; el scope es `catalog`, `auth` o `shared` según el cambio principal (T017–T019 van en commits `refactor(shared)`/`feat(auth)` aparte).
- No modificar nada dentro de `.specify/`, `.claude/` ni `.agents/`.

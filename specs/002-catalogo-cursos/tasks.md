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
- Los campos con restricciones se citan como `data-model.md` + `tabla.campo`; las reglas están allí y no se repiten.

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: dependencias, herramientas de prueba y configuración base de `services/catalog`

- [ ] T001 Añadir dependencias y scripts a `C/package.json` con las mismas versiones que `A/package.json`: express 5, zod, `@prisma/client`, `@prisma/adapter-pg`, `pg`, prisma 7.10.1, vitest, `@vitest/coverage-v8`, supertest, testcontainers, `@testcontainers/postgresql`, `@testcontainers/redis`, ajv, ajv-formats, yaml y sus `@types`; scripts `build` y `typecheck` con `prisma generate`, `test`, `test:coverage`, `test:integration`, `test:integration:pgbouncer`, `prisma:generate`, `prisma:migrate`; `lint` sobre `src tests`
- [ ] T002 [P] Crear `C/vitest.config.ts` con proyectos `unit` e `integration` y umbrales de 70 % (líneas, funciones, ramas y sentencias) solo sobre `src/domain/**` y `src/application/**` (excluye `src/application/ports/**`), de modo que `test:coverage` falle el CI si baja
- [ ] T003 [P] Añadir las variables de catalog a `.env.example` (solo marcadores): `DATABASE_URL`, `DIRECT_URL`, `DATABASE_REPLICA_URL`, `REDIS_URL`, `AUTH_JWKS_URL`, `PUBLIC_BASE_URL`, `CACHE_TTL_SECONDS`, `EDGE_MAX_AGE`, `EDGE_S_MAXAGE`, `EDGE_SWR`, `CDN_PURGER`, `CDN_PURGE_MODE`, `CF_ZONE_ID`, `CF_API_TOKEN`, `ENROLLMENT_CHECKER`, `ALLOW_FAKE_ENROLLMENTS`
- [ ] T004 [P] Añadir el paso `pnpm --filter @eis/catalog prisma:generate` al job `test` de `.github/workflows/ci.yml` (el cliente de Prisma está en `.gitignore`)
- [ ] T005 [P] Ajustar `C/tsconfig.json` para incluir `tests/` y `C/prisma.config.ts` (migraciones por `DIRECT_URL`, igual que `A/prisma.config.ts`); crear `C/.gitignore` con el cliente generado `src/infrastructure/prisma/generated`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: base común que MUST estar completa antes de cualquier historia: mover `requireRole`, añadir el claim `name`, esquema de datos, outbox, purga del borde y arnés de integración

**⚠️ CRITICAL**: ninguna historia puede empezar hasta terminar esta fase

### Tests first

- [ ] T006 [P] Pruebas unitarias de `requireRole` (sin contexto → 401 `UNAUTHORIZED`; rol no permitido → 403 `FORBIDDEN`; rol permitido o varios roles → continúa) en `SH/tests/require-role.test.ts`
- [ ] T007 [P] Ampliar `SH/tests/auth-guard.test.ts`: con claim `name` válido, `res.locals.auth.name` lo expone; sin `name` el guard **deja pasar** y `name` es `undefined`; un `name` que no es cadena responde 401 `TOKEN_INVALID`
- [ ] T008 [P] Ampliar las pruebas unitarias del servicio de tokens y de los casos de uso: `A/tests/unit/infrastructure/jose-token-service.test.ts` (el JWT firmado incluye `name`), `A/tests/unit/application/login.test.ts` y `A/tests/unit/application/refresh.test.ts` (el nombre del usuario se pasa a `signAccess`; cita `data-model.md` de auth `users.name`)
- [ ] T009 [P] Prueba de integración en `A/tests/integration/token-name-claim.test.ts`: el JWT de `POST /login` y de `POST /refresh` lleva `name` igual al de la cuenta, y `token-claims.md` documenta el claim
- [ ] T010 [P] Pruebas unitarias de la configuración (variables obligatorias, TTL con jitter acotado a 240–300 s, `CDN_PURGE_MODE` ∈ `url|tag`, `ENROLLMENT_CHECKER=fake` en producción exige `ALLOW_FAKE_ENROLLMENTS=true`) en `C/tests/unit/infrastructure/config.test.ts`
- [ ] T011 [P] Pruebas unitarias de `ReadExecutor` (réplica por defecto; ante error de conexión o de tiempo reintenta una vez en el primario y abre el interruptor 10 s; sin réplica usa el primario) en `C/tests/unit/infrastructure/read-executor.test.ts`
- [ ] T012 [P] Pruebas unitarias del middleware `requireTokenName`: sin `name` en el contexto responde 401 `TOKEN_OUTDATED` con mensaje en español que pide renovar la sesión; con `name` continúa, en `C/tests/unit/http/require-token-name.test.ts`
- [ ] T013 [P] Pruebas unitarias del `OutboxRelay` (procesa en orden, marca `processed_at`, reintenta con retroceso exponencial al fallar, no duplica efectos al repetirse, alerta si la fila más antigua supera 60 s) en `C/tests/unit/infrastructure/outbox-relay.test.ts` (cita `data-model.md` `outbox.kind`, `outbox.attempts`, `outbox.available_at`)
- [ ] T014 [P] Pruebas unitarias del constructor de URLs de purga y de los purgadores en `C/tests/unit/infrastructure/cdn.test.ts`: modo `url` produce detalle, primera página de reseñas, `/courses`, `?page=2`, `?page=3` y `?category=<slug>` con `PUBLIC_BASE_URL`, en lotes de 30; modo `tag` produce `catalog-list` y `course-<slug>`; `NoopCdnPurger` no hace nada y `LogCdnPurger` registra
- [ ] T015 [P] Prueba de integración del outbox con PostgreSQL y Redis reales en `C/tests/integration/outbox.test.ts`: el relé incrementa `courses:list:ver` y `course:{slug}:ver` y publica en `catalog:events`; dos relés a la vez no duplican (`SKIP LOCKED`); filas pendientes tras una caída se procesan al reiniciar; un fallo de Redis reintenta sin perder la fila

### Implementation

- [ ] T016 Mover `requireRole` a `SH/src/require-role.ts` (tipo `AuthRole` de `auth-guard.ts`), exportarlo en `SH/src/index.ts`, hacer que `A/src/http/routes/admin.routes.ts` lo importe de `@eis/shared` y eliminar `A/src/http/middleware/require-role.ts` (las pruebas de `roles.test.ts` de auth siguen en verde)
- [ ] T017 Añadir `name?: string` a `AuthContext` en `SH/src/auth-guard.ts`: se lee del claim si es cadena, es opcional (los tokens emitidos antes del despliegue no lo traen) y un valor que no sea cadena responde 401 `TOKEN_INVALID`
- [ ] T018 Añadir el claim `name` al JWT de `auth`: `name` en `AccessClaims` (`A/src/application/ports/token-service.ts`), firmado en `A/src/infrastructure/security/jose-token-service.ts` y pasado desde `A/src/application/use-cases/login.ts` y `refresh.ts` (cita `data-model.md` de auth `users.name`); actualizar los falsos en `A/tests/support/fakes/` y `specs/001-modulo-autenticacion/contracts/token-claims.md` si hiciera falta
- [ ] T019 Definir `C/prisma/schema.prisma` (esquema `catalog`, `@@schema("catalog")`) con `categories`, `courses`, `sections`, `lessons`, `submissions`, `reviews`, `audit_log` y `outbox` según `data-model.md`, citando: `courses.slug`, `courses.title`, `courses.description`, `courses.status`, `courses.modality`, `courses.price_cents`, `courses.access_start`, `courses.access_end`, `courses.min_progress_pct`, `courses.duration_seconds`, `courses.rating_sum`, `courses.rating_count`, `courses.rating_avg` (solo lectura), `courses.search_vector` (`Unsupported`), `courses.version`, `courses.rejection_reason`, `courses.teacher_name`, `sections.position`, `lessons.duration_seconds`, `lessons.position`, `submissions.kind`, `submissions.status`, `submissions.proposed`, `submissions.reason`, `reviews.rating`, `reviews.comment`, `reviews.hidden_reason`, `audit_log.action`, `outbox.kind`; y generar la migración inicial en `C/prisma/migrations/`
- [ ] T020 Completar a mano la migración (SQL) en `C/prisma/migrations/<fecha>_init/migration.sql`: `CREATE EXTENSION IF NOT EXISTS unaccent`, configuración `catalog.es_unaccent` (copia de `spanish` con `unaccent` antes de `spanish_stem`), trigger que mantiene `courses.search_vector` (pesos A título, B categoría y docente, C descripción) y toca los cursos al renombrar su categoría, columna generada `courses.rating_avg`, índices parciales de `status = 'published'` y GIN de `data-model.md`, `CHECK` de coherencia modalidad/precio/ventana solo si `status <> 'draft'`, índice único parcial de `submissions` con `status = 'pending'`, únicos deferrables de `sections.position` y `lessons.position`, único `(course_id, student_id)` y `CHECK` de `reviews.rating` y `reviews.comment` (cita `data-model.md` `courses.price_cents`, `courses.min_progress_pct`, `reviews.rating`, `reviews.comment`, `reviews.hidden_reason`)
- [ ] T021 [P] Implementar la configuración validada con Zod en `C/src/infrastructure/config.ts` (pasa las pruebas de T010)
- [ ] T022 Implementar el cliente Prisma con `write` (primario) y `read` (réplica si hay `DATABASE_REPLICA_URL`) y el `ReadExecutor` con respaldo al primario en `C/src/infrastructure/prisma/client.ts` y `read-executor.ts` (pasa T011)
- [ ] T023 [P] Definir los puertos en `C/src/application/ports/*.ts`: `Clock`, `Logger`, `AuditLog`, `Outbox`, `CacheInvalidator`, `CdnPurger`, `EventPublisher`; crear `SystemClock` en `C/src/infrastructure/clock/system-clock.ts`
- [ ] T024 [P] Crear adaptadores falsos en memoria de cada puerto en `C/tests/support/fakes/*.ts` (incluye `FakeClock`, `FakeOutbox`, `FakeCdnPurger`, `FakeEventPublisher`, `FakeCacheInvalidator`)
- [ ] T025 [P] Implementar el middleware de validación Zod (`validate({ params, query, body })` y `validated()`), el mapeo de errores de dominio y `requireTokenName` en `C/src/http/middleware/{validate,domain-errors,require-token-name}.ts` (pasa T012)
- [ ] T026 [P] Implementar `RedisCacheInvalidator` (`INCR` de `courses:list:ver`, `course:{slug}:ver` y `catalog:categories:ver`) y `RedisStreamEventPublisher` (`XADD catalog:events MAXLEN ~ 10000` con `type`, `occurredAt`, `requestId`, `payload`) en `C/src/infrastructure/redis/`
- [ ] T027 [P] Implementar el constructor de URLs de purga y `NoopCdnPurger`, `LogCdnPurger` en `C/src/infrastructure/cdn/` (pasa T014)
- [ ] T028 Implementar `PrismaOutbox` y `OutboxRelay` (`FOR UPDATE SKIP LOCKED` dentro de una transacción, retroceso exponencial, tarea de retención de 7 días, arranque y parada ordenada) en `C/src/infrastructure/outbox/` (pasa T013 y T015; depende de T019, T022, T026, T027)
- [ ] T029 Crear la composición de la aplicación: `C/src/container.ts`, `C/src/http/app.ts` (id de petición, `express.json` con límite, manejo de errores, `GET /health` que comprueba PostgreSQL y Redis) y `C/src/main.ts` (arranca el relé y cierra ordenadamente)
- [ ] T030 Crear el arnés de integración (Testcontainers de PostgreSQL y Redis, `prisma migrate deploy`, app con adaptadores reales, claves RS256 de prueba y JWKS local, `TEST_PGBOUNCER=1` opcional, helpers para crear docente, estudiante y Dirección con JWT, limpieza entre pruebas) en `C/tests/integration/helpers/harness.ts` (depende de T019 y T029)
- [ ] T031 [P] Crear `C/scripts/seed-categories.mjs` con la lista inicial de categorías de la Escuela (idempotente) y documentar su uso en `C/README.md`
- [ ] T032 [P] Crear `C/Dockerfile` (mismo patrón que `A/Dockerfile`, con `prisma generate`) y añadir el servicio `catalog` a `infra/docker-compose.yml` con `AUTH_JWKS_URL`, Redis, `DATABASE_REPLICA_URL`, TTL, borde y purga (sin valores por defecto para secretos)

**Checkpoint**: base lista; las historias pueden empezar

---

## Phase 3: User Story 1 - Explorar, buscar y filtrar el catálogo y ver el detalle (Priority: P1) 🎯 MVP

**Goal**: cualquier visitante, sin sesión, lista, busca y filtra cursos publicados y abre el detalle con su temario, con respuestas rápidas aunque miles lo hagan a la vez (FR-001…FR-009, FR-027).

**Independent Test**: con cursos publicados sembrados directamente en la base, un visitante sin token lista y filtra, busca "base de datos" sin tildes ni mayúsculas, abre el detalle y comprueba `X-Cache: MISS` y luego `HIT`; un borrador no se ve ni por su slug.

### Tests for User Story 1 (write first; MUST fail)

- [ ] T033 [P] [US1] Pruebas unitarias de `catalog-query` (rangos de `minPrice`/`maxPrice`, `minRating` 1–5, `pageSize` ≤ 50 por defecto 12, `page` ≤ 200, `q` ≤ 100 caracteres, orden `relevance` solo con `q`; mensajes en español; consulta canónica estable ante el orden de parámetros y los valores por defecto) en `C/tests/unit/domain/catalog-query.test.ts`
- [ ] T034 [P] [US1] Pruebas unitarias de la ventana de acceso (`upcoming`, `open`, `closed`; cita `data-model.md` `courses.access_start`, `courses.access_end`) y de la presentación de la valoración (un decimal; `null` si no hay reseñas; cita `data-model.md` `courses.rating_sum`, `courses.rating_count`) en `C/tests/unit/domain/access-window-and-rating.test.ts`
- [ ] T035 [P] [US1] Pruebas unitarias de la lectura con caché (acierto, fallo con single-flight, versión en la clave, TTL con jitter entre 240 y 300 s, coalescencia en proceso, Redis caído → lee la base de datos, caché negativa de 15 s) en `C/tests/unit/application/cached.test.ts`
- [ ] T036 [P] [US1] Pruebas unitarias de `list-courses`, `get-course` (404 idéntico para borrador, en revisión, rechazado e inexistente), `list-reviews` y `list-categories` con adaptadores falsos en `C/tests/unit/application/public-use-cases.test.ts`
- [ ] T037 [P] [US1] Pruebas unitarias del middleware de cabeceras (`Cache-Control` público configurable, `404` con `s-maxage=15`, `no-store` en errores y en rutas autenticadas, `Vary: Authorization`, `Cache-Tag` solo con `CDN_PURGE_MODE=tag`) en `C/tests/unit/http/cache-headers.test.ts`
- [ ] T038 [P] [US1] Prueba de integración del modelo de lectura en `C/tests/integration/catalog-read-model.test.ts`: búsqueda sin tildes ni mayúsculas en título, descripción, categoría y docente; filtros combinados con Y; orden por relevancia, novedad, valoración y precio; total y paginación; cursos sin reseñas fuera del filtro de valoración; ventana vencida fuera del listado pero accesible por detalle; el uso del índice GIN con `EXPLAIN`
- [ ] T039 [P] [US1] Prueba de integración de las rutas públicas en `C/tests/integration/public-routes.test.ts`: `GET /courses`, `/courses/{slug}`, `/courses/{slug}/reviews`, `/categories`; `X-Cache: MISS` y luego `HIT`; cabeceras de caché; 400 en español con parámetros inválidos; ningún curso no publicado visible (SC-005); catálogo vacío devuelve lista vacía
- [ ] T040 [P] [US1] Prueba de integración de estampida en `C/tests/integration/stampede.test.ts`: 200 peticiones simultáneas al mismo detalle recién invalidado ejecutan **una** consulta a la base de datos (espía sobre el modelo de lectura) y todas reciben 200
- [ ] T041 [P] [US1] Prueba de integración de resiliencia en `C/tests/integration/read-resilience.test.ts`: con Redis detenido las rutas públicas responden 200 con `X-Cache: MISS`; con `DATABASE_REPLICA_URL` apuntando a un puerto sin servicio responden 200 desde el primario

### Implementation for User Story 1

- [ ] T042 [P] [US1] Implementar `catalog-query.ts` (validación y consulta canónica) en `C/src/domain/`
- [ ] T043 [P] [US1] Implementar `access-window.ts` y `rating.ts` en `C/src/domain/` y los errores de dominio en `C/src/domain/errors.ts`
- [ ] T044 [P] [US1] Definir los puertos `CatalogReadModel` y `CatalogCache` (get/set versionado, candado) en `C/src/application/ports/`
- [ ] T045 [US1] Implementar `PrismaCatalogReadModel` en `C/src/infrastructure/prisma/catalog-read-model.ts`: SQL parametrizado con `Prisma.sql` y `websearch_to_tsquery('catalog.es_unaccent', …)`, filtros, orden, `COUNT(*) OVER()`, solo `status = 'published'`, ventana vigente en el listado, lecturas por `ReadExecutor` (pasa T038; depende de T022)
- [ ] T046 [P] [US1] Implementar `RedisCatalogCache` (lectura de versión y valor, escritura con `EX` y jitter hacia abajo, candado `SET NX PX 5000` y liberación por script Lua) en `C/src/infrastructure/redis/catalog-cache.ts`
- [ ] T047 [US1] Implementar la lectura con caché (versión, single-flight, sondeo cada 25 ms hasta 2 s, coalescencia en proceso, falla abierta) en `C/src/application/use-cases/cached.ts` (pasa T035 y T040)
- [ ] T048 [US1] Implementar `list-courses`, `get-course`, `list-reviews` y `list-categories` en `C/src/application/use-cases/public/` (pasa T036)
- [ ] T049 [P] [US1] Esquemas Zod de las rutas públicas en `C/src/http/schemas/public.ts`
- [ ] T050 [P] [US1] Implementar el middleware de cabeceras de caché en `C/src/http/middleware/cache-headers.ts` (pasa T037)
- [ ] T051 [US1] Implementar `C/src/http/routes/public.routes.ts` y `C/src/http/presenters.ts`, y montarlos en `C/src/http/app.ts` sin `auth-guard` (pasa T039 y T041)
- [ ] T052 [P] [US1] Crear `C/scripts/seed-load-courses.mjs`: inserta N cursos publicados con temario y reseñas de prueba (solo entornos de prueba; usa `DIRECT_URL`)

**Checkpoint**: la consulta pública funciona y es demostrable de forma independiente (MVP)

---

## Phase 4: User Story 2 - El docente crea y edita sus cursos y los envía a revisión (Priority: P2)

**Goal**: el docente crea cursos en borrador con temario, precio y modalidad, los edita, los envía a revisión o los retira, y edita cursos publicados con la regla de FR-013 (opción B).

**Independent Test**: como docente, crear un curso con dos secciones y tres clases, editarlo, enviarlo; comprobar que no aparece en el catálogo público, que otro docente no lo ve ni lo modifica y que un curso incompleto no se envía. Sobre un curso publicado (sembrado), cambiar el título se ve en el catálogo y cambiar el precio queda como cambio pendiente sin alterar el precio vigente.

### Tests for User Story 2 (write first; MUST fail)

- [ ] T053 [P] [US2] Pruebas unitarias del dominio del curso (transiciones permitidas, `in_review` inmutable, campos sensibles frente a inmediatos, validación de precio y ventana, completitud para enviar con la lista de lo que falta; cita `data-model.md` `courses.status`, `courses.modality`, `courses.price_cents`, `courses.access_start`, `courses.access_end`, `courses.min_progress_pct`) en `C/tests/unit/domain/course.test.ts`
- [ ] T054 [P] [US2] Pruebas unitarias de `slug` (título + 6 caracteres aleatorios, solo `a-z0-9-`, inmutable; cita `data-model.md` `courses.slug`) y de `submission` (una sola pendiente, estados; cita `data-model.md` `submissions.status`, `submissions.kind`) en `C/tests/unit/domain/slug-and-submission.test.ts`
- [ ] T055 [P] [US2] Pruebas unitarias de `create-course` (el docente es el `sub`, nunca el cuerpo; `teacher_name` sale del claim `name`; borrador) y de `update-course` (borrador y rechazado aplican todo; publicado aplica lo inmediato y crea `submission(change)` con lo sensible; `in_review` → `COURSE_LOCKED`; versión vieja → `EDIT_CONFLICT`; otro cambio pendiente → `CHANGE_ALREADY_PENDING`; ajeno → 404; escribe auditoría y outbox) en `C/tests/unit/application/teacher-course.test.ts`
- [ ] T056 [P] [US2] Pruebas unitarias de `replace-syllabus` (reordena, recalcula `duration_seconds` y `lesson_count`, conserva ids, rechaza borrar clases de un curso publicado con inscritos con `SYLLABUS_HAS_ENROLLMENTS`; cita `data-model.md` `lessons.duration_seconds`, `sections.position`, `lessons.position`) en `C/tests/unit/application/replace-syllabus.test.ts`
- [ ] T057 [P] [US2] Pruebas unitarias de `submit-course` (incompleto → `COURSE_INCOMPLETE` con `details`; `draft` y `rejected` → `in_review`; estado inválido → `INVALID_STATE`), `withdraw-submission` (`in_review` → `draft`; cambio pendiente descartado), `list-my-courses` y `get-my-course` (motivo de rechazo y cambio pendiente visibles; cita `data-model.md` `courses.rejection_reason`) en `C/tests/unit/application/submit-withdraw-list.test.ts`
- [ ] T058 [P] [US2] Prueba de integración de repositorios en `C/tests/integration/course-repository.test.ts`: bloqueo optimista (0 filas → conflicto), reordenar secciones y clases en una transacción con únicos deferrables, una sola `submission` pendiente por curso (índice parcial), auditoría y filas de outbox escritas en la misma transacción
- [ ] T059 [P] [US2] Prueba de integración de las rutas del docente en `C/tests/integration/teacher-routes.test.ts`: roles (estudiante 403, otro docente 404, sin correo verificado 403 `EMAIL_NOT_VERIFIED`, token sin `name` 401 `TOKEN_OUTDATED`), crear, editar, temario, enviar, retirar, "mis cursos" solo propios, un borrador no aparece en el catálogo público, edición de un curso publicado: título inmediato (`MISS` con el título nuevo) y precio pendiente (el público conserva el vigente)

### Implementation for User Story 2

- [ ] T060 [P] [US2] Implementar `course.ts` (estados, transiciones, campos sensibles, completitud) y `slug.ts` en `C/src/domain/` (cita `data-model.md` `courses.status`, `courses.version`)
- [ ] T061 [P] [US2] Implementar `submission.ts` en `C/src/domain/` (cita `data-model.md` `submissions.status`, `submissions.proposed`)
- [ ] T062 [P] [US2] Definir los puertos `CourseRepository`, `CategoryRepository` (lectura) y `EnrollmentChecker` (`isEnrolled`, `hasEnrollments`) en `C/src/application/ports/`
- [ ] T063 [US2] Implementar `PrismaCourseRepository` (crear, `UPDATE … WHERE version = $n`, reemplazo de temario con recálculo de duración, listados de "mis cursos" desde el primario con cursor) y `PrismaAuditLog` en `C/src/infrastructure/prisma/` (pasa T058; cita `data-model.md` `audit_log.action`)
- [ ] T064 [P] [US2] Implementar `RedisEnrollmentChecker` (conjuntos `catalog:dev:enrolled:{courseId}`, solo desarrollo) en `C/src/infrastructure/enrollment/` y el script `C/scripts/dev-enroll.mjs` para rellenarlo; el arranque en producción con adaptador falso exige `ALLOW_FAKE_ENROLLMENTS=true`
- [ ] T065 [US2] Implementar los casos de uso `create-course`, `update-course`, `replace-syllabus`, `submit-course`, `withdraw-submission`, `list-my-courses` y `get-my-course` en `C/src/application/use-cases/teacher/` (cada escritura inserta auditoría y filas de outbox en la misma transacción; pasa T055–T057)
- [ ] T066 [P] [US2] Esquemas Zod de las rutas del docente en `C/src/http/schemas/teacher.ts`
- [ ] T067 [US2] Implementar `C/src/http/routes/teacher.routes.ts` con `createAuthGuard` (`remoteJwks(AUTH_JWKS_URL)`), `requireRole('teacher')`, `requireVerifiedEmail` y `requireTokenName` en las escrituras, y `private, no-store`; montarlo en `C/src/http/app.ts` (pasa T059)

**Checkpoint**: US1 y US2 funcionan de forma independiente

---

## Phase 5: User Story 3 - La Dirección autoriza o rechaza los cursos en revisión (Priority: P2)

**Goal**: la Dirección revisa los envíos, autoriza (publica o aplica el cambio pendiente) o rechaza con motivo, administra las categorías, y el catálogo refleja la decisión en menos de 5 minutos.

**Independent Test**: con un curso en revisión, la Dirección lo autoriza y aparece en el catálogo (y el detalle pasa de 404 a 200); con otro lo rechaza con motivo y el docente lo ve; un cambio de precio pendiente se aplica solo al autorizarlo; un docente no puede autorizar ni su propio curso.

### Tests for User Story 3 (write first; MUST fail)

- [ ] T068 [P] [US3] Pruebas unitarias de `approve-submission` (`initial` → `published` con `published_at`, quién y cuándo, evento `course.published` y orden de invalidación en el outbox; `change` aplica `proposed` sobre los valores vigentes; envío no pendiente → `INVALID_STATE`; cita `data-model.md` `courses.published_at`, `submissions.decided_by`, `submissions.decided_at`) en `C/tests/unit/application/approve-submission.test.ts`
- [ ] T069 [P] [US3] Pruebas unitarias de `reject-submission` (motivo vacío → validación; `initial` → `rejected` con `courses.rejection_reason`; `change` rechazado conserva los valores anteriores; historial y auditoría; cita `data-model.md` `submissions.reason`, `courses.rejection_reason`), `list-submissions` (más antiguos primero) y `get-course-as-director` en `C/tests/unit/application/reject-and-list.test.ts`
- [ ] T070 [P] [US3] Pruebas unitarias de `manage-category` (nombre único, slug derivado, invalida categorías y listado; cita `data-model.md` `categories.name`, `categories.slug`) en `C/tests/unit/application/manage-category.test.ts`
- [ ] T071 [P] [US3] Prueba de integración del flujo de publicación en `C/tests/integration/publication-flow.test.ts`: enviar → el detalle público es 404 → autorizar → el relé invalida y el detalle y el listado muestran el curso en segundos (SC-004) → `course.published` en `catalog:events` → el purgador falso recibió las URLs; un cambio de precio queda pendiente y solo cambia el vigente al autorizar; con el relé detenido las filas esperan y se procesan al reiniciarlo
- [ ] T072 [P] [US3] Prueba de integración de las rutas de la Dirección en `C/tests/integration/director-routes.test.ts`: bandeja con filtro por estado y cursor, docente o estudiante → 403 (incluido el autor del curso), autorizar o rechazar dos veces → 409 `INVALID_STATE`, rechazo sin motivo → 400, historial en `get-course-as-director`, `POST`/`PUT /categories` (nombre repetido → 409; 403 a otros roles)

### Implementation for User Story 3

- [ ] T073 [US3] Implementar `approve-submission` y `reject-submission` en `C/src/application/use-cases/director/` (transacción con `FOR UPDATE` sobre envío y curso; aplica `proposed`; auditoría con valor anterior y nuevo; filas de outbox `cache` y `event`; pasa T068 y T069)
- [ ] T074 [P] [US3] Implementar `list-submissions`, `get-course-as-director` y `manage-category` en `C/src/application/use-cases/director/`
- [ ] T075 [US3] Ampliar `PrismaCourseRepository` y crear `PrismaCategoryRepository` y `PrismaSubmissionRepository` (bandeja con cursor, historial) en `C/src/infrastructure/prisma/` (cita `data-model.md` `submissions.submitted_at`, `categories.slug`)
- [ ] T076 [P] [US3] Esquemas Zod de las rutas de la Dirección y de categorías en `C/src/http/schemas/director.ts`
- [ ] T077 [US3] Implementar `C/src/http/routes/director.routes.ts` y las rutas `POST`/`PUT /categories` con `requireRole('director')` y `requireVerifiedEmail`; montarlos en `C/src/http/app.ts` (pasa T072)
- [ ] T078 [US3] Conectar el relé en `C/src/container.ts` con el `CdnPurger` elegido por `CDN_PURGER` y `CDN_PURGE_MODE`, y registrar en el log la purga y el retraso del outbox (pasa T071)

**Checkpoint**: el flujo borrador → revisión → publicado → visible en el catálogo funciona de extremo a extremo

---

## Phase 6: User Story 4 - Reseñas y valoración de los estudiantes inscritos (Priority: P3)

**Goal**: el estudiante inscrito deja una reseña por curso y puede editarla; la valoración promedio se mantiene exacta; la Dirección puede ocultar una reseña con motivo.

**Independent Test**: con un estudiante inscrito y otro no, dejar una reseña, editarla, intentar una segunda (409) y comprobar que el no inscrito es rechazado; la Dirección oculta la reseña y el promedio la excluye.

### Tests for User Story 4 (write first; MUST fail)

- [ ] T079 [P] [US4] Pruebas unitarias del dominio de reseñas (valoración entera 1–5, comentario 1–2 000 caracteres no vacío, cálculo del delta de `rating_sum` y `rating_count` al crear, editar, ocultar y mostrar; cita `data-model.md` `reviews.rating`, `reviews.comment`, `reviews.hidden_reason`, `courses.rating_sum`, `courses.rating_count`) en `C/tests/unit/domain/review.test.ts`
- [ ] T080 [P] [US4] Pruebas unitarias de `create-review` (no inscrito → `NOT_ENROLLED`; curso no publicado → 404; segunda reseña → `REVIEW_EXISTS`; `author_name` del claim `name`; outbox con `course.reviewed` y **sin** invalidar el listado), `update-my-review` (marca `edited_at`; el promedio sustituye la valoración anterior) y `get-my-review` en `C/tests/unit/application/review-use-cases.test.ts`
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
- [ ] T091 [P] Escribir `C/README.md` (variables de entorno, caché y cabeceras, purga por URL y por etiqueta, regla de borde de Cloudflare con URLs canónicas, siembra de categorías y de cursos de carga, inscripciones de desarrollo) y enlazar el servicio desde `infra/README.md`
- [ ] T092 [P] Escribir el escenario k6 `tests/load/catalog-read.js`: fases `normal` (carga baja) y `peak` (5 000 visitantes virtuales) sobre listado con búsqueda y filtros y detalle de cursos sembrados; métricas `cache_hit_rate` (proporción de `X-Cache: HIT`) y `edge_cacheable` (`Cache-Control` público); umbrales: p95 < 1 s en `normal`, p95 < 2 s y < 1 % de errores en `peak`, `cache_hit_rate > 0.95` tras el calentamiento; documentarlo en `tests/load/README.md`
- [ ] T093 Verificar el rendimiento de la ruta de lectura en el origen sin Redis ni borde (`EXPLAIN (ANALYZE)` de las consultas de T045 con 5 000 cursos sembrados): la búsqueda usa el índice GIN y los filtros usan los índices parciales; registrar el resultado en `specs/002-catalogo-cursos/research.md` (R-04)
- [ ] T094 Ejecutar `pnpm lint`, `pnpm typecheck`, `pnpm --filter @eis/catalog test:coverage` (≥ 70 % en domain y application), `pnpm --filter @eis/shared test:coverage`, `pnpm --filter @eis/auth test:coverage`, `pnpm -r --if-present run test:integration` y `pnpm --filter @eis/catalog test:integration:pgbouncer`; corregir lo que falle
- [ ] T095 Recorrer `specs/002-catalogo-cursos/quickstart.md` de punta a punta con catalog y auth levantados en contenedores (`pnpm infra:apps:up`) y ajustar el quickstart a lo observado
- [ ] T096 [P] Marcar con `[x]` las tareas completadas de este archivo y confirmar en la PR que cada cambio de API actualizó `C/openapi.yaml` (constitución, flujo de desarrollo)
- [ ] T097 **Final**: con la infraestructura, auth y catalog en contenedores y `seed-load-courses.mjs` aplicado, ejecutar `k6 run -e BASE_URL=http://localhost:8080/api/catalog tests/load/catalog-read.js` y comprobar `cache_hit_rate > 0.95` y los umbrales de SC-001 y SC-002; registrar la tasa de aciertos, los p95, el hardware y las réplicas usadas en `tests/load/README.md` (sección "Medición de referencia: catálogo") y en `specs/002-catalogo-cursos/quickstart.md`. Si la tasa no llega al 95 %, diagnosticar con `X-Cache` antes de cerrar (claves mal canonizadas, TTL, invalidaciones excesivas)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sin dependencias.
- **Foundational (Phase 2)**: depende de Setup y **bloquea** todas las historias. Dentro de la fase: pruebas T006–T015 primero; T016–T018 (shared y auth) son independientes del esquema; T019 → T020 → T028 → T029 → T030.
- **US1 (Phase 3, P1)**: depende de Foundational. Es el MVP.
- **US2 (Phase 4, P2)**: depende de Foundational. No depende de US1 para sus pruebas (siembra cursos publicados en la base); su resultado se ve en la ruta pública de US1.
- **US3 (Phase 5, P2)**: depende de Foundational y de US2 (necesita cursos en revisión y `CourseRepository`).
- **US4 (Phase 6, P3)**: depende de Foundational y de que exista un curso publicado (siembra o US3); reutiliza `EnrollmentChecker` de US2 (T062, T064).
- **Polish (Phase 7)**: depende de las historias que se entreguen. T097 es la última tarea.

### Within Each User Story

- Las pruebas se escriben primero y deben fallar antes de implementar.
- Dominio → puertos → repositorios y adaptadores → casos de uso → esquemas → rutas.
- Las tareas que tocan `C/src/http/app.ts`, `C/src/container.ts` o `PrismaCourseRepository` se hacen en serie.

### Parallel Opportunities

- Setup: T002–T005.
- Foundational: pruebas T006–T015 en paralelo; T016–T018 en paralelo con T019–T020; T021, T023–T027, T031, T032 en paralelo.
- US1: todas las pruebas T033–T041 en paralelo; T042–T044, T046, T049, T050, T052 en paralelo.
- US2: pruebas T053–T059 en paralelo; T060–T062, T064, T066 en paralelo.
- US3: pruebas T068–T072 en paralelo; T074 y T076 en paralelo.
- US4: pruebas T079–T083 en paralelo; T084, T085, T088 en paralelo.
- Con varios desarrolladores, tras Foundational: A toma US1, B toma US2 y, cuando B termine, US3; C prepara US4 y el k6.

### Parallel Example: User Story 1

```text
# Pruebas de US1 a la vez:
T033 catalog-query · T034 access-window-and-rating · T035 cached · T036 public-use-cases
T037 cache-headers · T038 catalog-read-model · T039 public-routes · T040 stampede · T041 read-resilience

# Luego, en paralelo: T042 catalog-query.ts · T043 access-window.ts y rating.ts · T044 puertos
# · T046 RedisCatalogCache · T049 schemas · T050 cache-headers · T052 seed-load-courses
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
4. Polish → contrato, cobertura, PgBouncer, quickstart y verificación con k6 (T097).

### Notas

- `[P]` solo cuando los archivos son distintos y no hay dependencias pendientes.
- Un commit por fase (o por grupo lógico), en inglés y con Conventional Commits `tipo(scope): descripción`; el scope es `catalog`, `auth` o `shared` según el cambio principal (T016–T018 van en commits `refactor(shared)`/`feat(auth)` aparte).
- No modificar nada dentro de `.specify/`, `.claude/` ni `.agents/`.

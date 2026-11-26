# Tasks: Módulo de Autenticación

**Input**: Documentos de diseño en `/specs/001-modulo-autenticacion/` (spec.md, plan.md, research.md, data-model.md, contracts/, quickstart.md) y [ADR-013](../../docs/adr/ADR-013-revocacion-inmediata-de-sesiones.md)

**Prerequisites**: plan.md, spec.md

**CI**: el job `test` de `.github/workflows/ci.yml` ya ejecuta cobertura e integración (Testcontainers) con `pnpm -r --if-present`; cada paquete debe exponer los scripts `test:coverage` y `test:integration`.

**Tests**: Obligatorios (constitución, principio IV: prueba primero). En cada fase las pruebas van **antes** de la implementación y MUST fallar antes de implementar. Cobertura mínima de 70 % en `domain` y `application`; cada endpoint con prueba de integración.

**Organization**: Tareas agrupadas por historia de usuario. Orden de fases por prioridad: P1 (US1, US2), luego P2 (US3, US4, US5, US7) y P3 (US6).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: se puede hacer en paralelo (archivos distintos, sin dependencias pendientes)
- **[Story]**: historia de usuario de spec.md (US1…US7)
- Rutas relativas a la raíz del repositorio. `S` = `services/auth`. Las pruebas viven en `services/auth/tests/{unit,integration}`.
- Los campos con restricciones se citan como `data-model.md` + `Entidad.campo`; las reglas están allí y no se repiten.

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: dependencias, herramientas de prueba y configuración base

- [x] T001 Añadir dependencias y scripts (`test`, `test:integration`, `test:coverage`, `prisma:migrate`, `prisma:generate`) en `services/auth/package.json`: express 5, zod, @prisma/client, prisma, argon2, jose, cookie-parser, geoip-lite, vitest, @vitest/coverage-v8, supertest, testcontainers, @testcontainers/postgresql, @testcontainers/redis y sus `@types`
- [x] T002 [P] Crear `services/auth/vitest.config.ts` con proyectos `unit` e `integration` y umbrales de cobertura (líneas, funciones, ramas y sentencias) de 70 % solo sobre `src/domain/**` y `src/application/**`, de modo que `test:coverage` falle (y con él el job `test` del CI) si alguno baja de 70 %
- [x] T003 [P] Añadir variables de auth a `.env.example` (sin valores reales): `DATABASE_URL` (por PgBouncer), `DIRECT_URL`, `DATABASE_REPLICA_URL` (opcional), `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY`, `JWT_KEY_ID`, `COOKIE_SECURE`, `SEED_DIRECTOR_NAME`, `SEED_DIRECTOR_EMAIL`, `SEED_DIRECTOR_PASSWORD`, parámetros de argon2, `ARGON2_MAX_CONCURRENCY`, `ARGON2_MAX_QUEUE` y `UV_THREADPOOL_SIZE`
- [x] T004 [P] Crear `services/auth/scripts/generate-dev-keys.mjs`, que genera un par RSA de desarrollo e imprime las variables para `.env` sin escribir claves en el repositorio

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: base común que MUST estar completa antes de cualquier historia

**⚠️ CRITICAL**: ninguna historia puede empezar hasta terminar esta fase

### Tests first

- [x] T005 [P] Pruebas unitarias de `normalizeEmail` y `Role` en `services/auth/tests/unit/domain/email-and-role.test.ts` (cita `data-model.md` `users.email`, `users.role`)
- [x] T006 [P] Pruebas unitarias de la política de contraseña (mínimo de 10 caracteres de la spec, sin otras reglas) en `services/auth/tests/unit/domain/password-policy.test.ts`
- [x] T007 [P] Pruebas unitarias de la validación de variables de entorno en `services/auth/tests/unit/infrastructure/config.test.ts`
- [x] T008 [P] Pruebas unitarias de la selección de cliente Prisma: con `DATABASE_REPLICA_URL` las lecturas usan la réplica, sin ella usan el primario, y las escrituras y transacciones siempre el primario, en `services/auth/tests/unit/infrastructure/prisma-client.test.ts`
- [x] T009 [P] Añadir a `packages/shared` vitest (con scripts `test` y `test:coverage`) y la dependencia `jose`, y crear la prueba del middleware de id de petición en `packages/shared/tests/request-id.test.ts`

### Implementation

- [x] T010 [P] Implementar `normalizeEmail`, `Role` y errores de dominio en `services/auth/src/domain/{email-normalizer,role,errors}.ts` (`data-model.md` `users.email`, `users.role`)
- [x] T011 [P] Implementar la política de contraseña en `services/auth/src/domain/password-policy.ts`
- [x] T012 Definir `services/auth/prisma/schema.prisma` (esquema `auth`, `@@schema("auth")`) con los modelos `users`, `email_tokens`, `sessions`, `role_changes` y `security_events` según `data-model.md`, haciendo cumplir en el esquema: unicidad de `users.email` (normalizado) y de `email_tokens.token_hash`, longitud de `users.name` y `sessions.device`, enums de `users.role`, `email_tokens.type`, `sessions.end_reason`, `role_changes.from_role` y `role_changes.to_role`, tipos de `sessions.ip` y `security_events.ip`, `security_events.request_id` y `security_events.metadata`, y los índices de `sessions` y `security_events`, y generar la migración inicial en `services/auth/prisma/migrations/`
- [x] T013 [P] Implementar la configuración validada con Zod en `services/auth/src/infrastructure/config.ts` (pasa las pruebas de configuración de esta fase)
- [x] T014 [P] Definir los puertos en `services/auth/src/application/ports/*.ts`: `UserRepository`, `EmailTokenRepository`, `SessionStore`, `SessionHistoryRepository`, `LoginThrottle`, `PasswordHasher`, `TokenService`, `EmailSender`, `GeoLocator`, `Clock`, `AuditLog`, `SecurityEventRepository`
- [x] T015 [P] Implementar el adaptador real `SystemClock` del puerto `Clock` en `services/auth/src/infrastructure/clock/system-clock.ts` (el falso `FakeClock` vive en `services/auth/tests/support/fakes/`)
- [x] T016 [P] Crear adaptadores falsos en memoria para cada puerto en `services/auth/tests/support/fakes/*.ts` (incluye `FakeEmailSender`, `FakeClock`, `FakeGeoLocator`)
- [x] T017 [P] Implementar el middleware de id de petición con logs JSON (pino) en `packages/shared/src/request-id.ts` y exportarlo en `packages/shared/src/index.ts`
- [x] T018 Implementar el cliente Prisma con dos clientes, `write` (primario) y `read` (réplica si existe `DATABASE_REPLICA_URL`, con respaldo al primario), que los repositorios reciben por inyección en `services/auth/src/infrastructure/prisma/client.ts`
- [x] T019 Implementar `AuditLog` sobre Prisma en `services/auth/src/infrastructure/prisma/security-event-repository.ts` (`data-model.md` `security_events.type`, `security_events.metadata`, `security_events.ip`, `security_events.request_id`: nunca guardar contraseñas ni tokens; depende del esquema y del cliente Prisma)
- [x] T020 Crear la composición de la aplicación: `services/auth/src/container.ts`, middleware de validación Zod y de mapeo de errores en `services/auth/src/http/middleware/`, y actualizar `services/auth/src/http/app.ts` y `services/auth/src/main.ts` (mantiene `GET /health`, añade id de petición y `cookie-parser`); el middleware `validate({ params, query, body })` con Zod es obligatorio en toda ruta
- [x] T021 Crear el arnés de integración (Testcontainers de PostgreSQL y Redis, `prisma migrate deploy`, construcción de la app con adaptadores reales, limpieza entre pruebas) en `services/auth/tests/integration/helpers/harness.ts` (depende del esquema y de la composición de la aplicación de esta fase)

**Checkpoint**: base lista; las historias pueden empezar

---

## Phase 3: User Story 1 - Registro y verificación de correo (Priority: P1) 🎯 MVP

**Goal**: registrar cuentas de estudiante y verificar el correo por enlace de un solo uso.

**Independent Test**: registrar una cuenta, comprobar que queda sin verificar, usar el token del correo y comprobar que queda verificada (ver quickstart pasos 1–2).

### Tests for User Story 1 ⚠️ (escribir primero y ver fallar)

- [x] T022 [P] [US1] Pruebas unitarias del caso de uso `register` (correo duplicado con otra capitalización, rol `student`, envío de correo, fallo del correo no bloquea) en `services/auth/tests/unit/application/register.test.ts`
- [x] T023 [P] [US1] Pruebas unitarias de `verify-email` y `resend-verification` (vencido, usado, reemplazado, límite de 3 reenvíos por hora) en `services/auth/tests/unit/application/verify-email.test.ts`
- [x] T024 [P] [US1] Pruebas unitarias del dominio de token de correo (vigencia de 24 h, un solo uso) en `services/auth/tests/unit/domain/email-token.test.ts`
- [x] T025 [P] [US1] Prueba de integración de `POST /register`, `POST /verify-email` y `POST /verify-email/resend` (códigos 201, 400, 409, 410, 202, 429 de `services/auth/openapi.yaml`) en `services/auth/tests/integration/register-verify.test.ts`

### Implementation for User Story 1

- [x] T026 [P] [US1] Implementar las entidades `User` y `EmailToken` en `services/auth/src/domain/{user,email-token}.ts` (`data-model.md` `users.name`, `users.email_verified_at`, `email_tokens.type`, `email_tokens.expires_at`, `email_tokens.used_at`)
- [x] T027 [P] [US1] Implementar `PasswordHasher` con argon2id en `services/auth/src/infrastructure/security/argon2-password-hasher.ts` y el hash SHA-256 de tokens en `services/auth/src/infrastructure/security/token-hash.ts` (`data-model.md` `email_tokens.token_hash`)
- [x] T028 [P] [US1] Implementar `UserRepository` y `EmailTokenRepository` sobre Prisma en `services/auth/src/infrastructure/prisma/{user-repository,email-token-repository}.ts` (consumo del token en una transacción; lecturas por el cliente `read`, salvo las que siguen a una escritura reciente o van en transacción, que usan el primario)
- [x] T029 [P] [US1] Implementar `RedisStreamEmailSender` (stream `notifications:email`, `MAXLEN ~ 10000`, evento con `locale: "es"`, según `contracts/redis-and-events.md`) en `services/auth/src/infrastructure/email/redis-stream-email-sender.ts`
- [x] T030 [P] [US1] Implementar el limitador de reenvíos en `services/auth/src/infrastructure/redis/resend-limiter.ts`
- [x] T031 [US1] Implementar los casos de uso `register`, `verify-email` y `resend-verification` en `services/auth/src/application/use-cases/` (depende de las tareas anteriores de US1)
- [x] T032 [US1] Implementar esquemas Zod y rutas de los tres endpoints en `services/auth/src/http/{schemas/register.ts,routes/register.routes.ts}` con mensajes en español y respuestas genéricas donde `openapi.yaml` lo indica
- [x] T033 [US1] Registrar eventos `register` y `email_verified` en `AuditLog` desde los casos de uso (`data-model.md` `security_events.type`)

**Checkpoint**: US1 funciona y se prueba sola

---

## Phase 4: User Story 2 - Inicio y cierre de sesión (Priority: P1)

**Goal**: iniciar, refrescar y cerrar sesión con JWT RS256 y refresh rotatorio; revocación inmediata en todo el sistema ([ADR-013](../../docs/adr/ADR-013-revocacion-inmediata-de-sesiones.md)).

**Independent Test**: iniciar sesión con credenciales válidas e inválidas, usar el token, cerrar sesión y comprobar que el mismo token recibe 401 en menos de 5 s; comprobar `ev=false` en cuentas sin verificar.

### Tests for User Story 2 ⚠️

- [x] T034 [P] [US2] Pruebas unitarias de `login` (credenciales erróneas con mensaje genérico, claims `role` y `ev`), `logout`, `refresh` (rotación y detección de reutilización) y `get-me` en `services/auth/tests/unit/application/{login,logout,refresh,get-me}.test.ts`
- [x] T035 [P] [US2] Pruebas unitarias del servicio de tokens (firma RS256, `kid`, claims de `contracts/token-claims.md`, JWKS) en `services/auth/tests/unit/infrastructure/jose-token-service.test.ts`
- [x] T036 [P] [US2] Pruebas del `auth-guard` (firma inválida, vencido, sesión inexistente, **503 con `Retry-After` si Redis no responde**, rutas públicas exentas) en `packages/shared/tests/auth-guard.test.ts`; incluye que `requireVerifiedEmail` rechaza con 403 `EMAIL_NOT_VERIFIED` los tokens con `ev=false` y deja pasar `ev=true` (FR-006, SC-007)
- [x] T037 [P] [US2] Prueba de integración de `POST /login`, `POST /refresh`, `POST /logout`, `GET /me` y `GET /.well-known/jwks.json` (cookie `httpOnly`/`Secure`/`SameSite=Strict`, 200/401) en `services/auth/tests/integration/login-logout.test.ts`
- [x] T038 [P] [US2] Prueba de integración de revocación inmediata: tras `logout` el access token recibe 401 en < 5 s, y con Redis detenido una ruta protegida responde 503 y no 200 (ADR-013, SC-008) en `services/auth/tests/integration/revocation.test.ts`
- [x] T039 [P] [US2] Pruebas unitarias de sobrecarga: con la cola de argon2 llena, `login` responde `SERVICE_BUSY` (503 con `Retry-After`) sin calcular el hash, y se recupera al vaciarse, en `services/auth/tests/unit/application/login-overload.test.ts`
- [x] T040 [P] [US2] Pruebas unitarias de `reconcile-expired-sessions` (cierra con `sessions.end_reason` = `expired` las filas abiertas cuya sesión ya no existe en Redis; no toca las vivas) en `services/auth/tests/unit/application/reconcile-expired-sessions.test.ts`

### Implementation for User Story 2

- [x] T041 [P] [US2] Implementar la entidad `Session` en `services/auth/src/domain/session.ts` (`data-model.md` `sessions.device`, `sessions.ip`, `sessions.country`, `sessions.end_reason`)
- [x] T042 [P] [US2] Implementar `TokenService` con `jose` (RS256, 15 min, claims `sub`, `sid`, `role`, `ev`) y el endpoint JWKS en `services/auth/src/infrastructure/security/jose-token-service.ts`
- [x] T043 [P] [US2] Implementar `SessionStore` en Redis (claves `auth:sessions:{uid}` y `auth:session:{uid}:{sid}`, script Lua `create_session` atómico, `exists`, `revoke`, `rotateRefresh` con hash previo) en `services/auth/src/infrastructure/redis/session-store.ts` y `services/auth/src/infrastructure/redis/lua/create-session.lua`
- [x] T044 [P] [US2] Implementar `SessionHistoryRepository` en `services/auth/src/infrastructure/prisma/session-history-repository.ts` (`data-model.md` `sessions.created_at`, `sessions.ended_at`; lecturas por el cliente `read` con respaldo al primario)
- [x] T045 [P] [US2] Implementar `auth-guard` (JWKS con caché de 10 min, firma, `iss`, `aud`, `exp`, `EXISTS` en Redis, falla cerrada con 503) y `requireVerifiedEmail` en `packages/shared/src/auth-guard.ts`, y exportarlos
- [x] T046 [P] [US2] Implementar la cola de concurrencia acotada para argon2 (`ARGON2_MAX_CONCURRENCY`, `ARGON2_MAX_QUEUE`) en `services/auth/src/infrastructure/security/argon2-password-hasher.ts`, que lanza un error de dominio `ServiceBusy` al llenarse
- [x] T047 [US2] Implementar los casos de uso `login`, `logout`, `refresh` y `get-me` en `services/auth/src/application/use-cases/` (registra dispositivo e IP; vigencia deslizante de 7 días con tope de 30; mapea `ServiceBusy` a 503 con `Retry-After`) y el caso de uso `reconcile-expired-sessions`, que `login` invoca para la cuenta que ingresa (`data-model.md` `sessions.end_reason`, `sessions.ended_at`)
- [x] T048 [US2] Implementar esquemas y rutas de `/login`, `/refresh`, `/logout`, `/me` y `/.well-known/jwks.json` en `services/auth/src/http/{schemas/session.ts,routes/session.routes.ts}`, con el middleware de autenticación basado en `auth-guard`
- [x] T049 [US2] Registrar eventos `login_ok`, `login_failed`, `logout` y `token_reuse` en `AuditLog` (`data-model.md` `security_events.type`)

**Checkpoint**: US1 y US2 funcionan; MVP completo

---

## Phase 5: User Story 3 - Límite de 2 sesiones activas (Priority: P2)

**Goal**: como máximo 2 sesiones activas por cuenta, aun con inicios simultáneos; avisar al usuario.

**Independent Test**: iniciar sesión tres veces con la misma cuenta y comprobar que la primera queda cerrada con aviso; lanzar 10 inicios simultáneos y comprobar que quedan ≤ 2 activas.

### Tests for User Story 3 ⚠️

- [x] T050 [P] [US3] Pruebas unitarias de `login` con expulsión (tercera sesión cierra la más antigua; con 1 sesión no expulsa; `evictedSessions` informado) en `services/auth/tests/unit/application/login-session-limit.test.ts`
- [x] T051 [P] [US3] Prueba de integración del script Lua con Redis real: concurrencia de 10 inicios simultáneos → ≤ 2 activas (SC-004) en `services/auth/tests/integration/session-limit.concurrent.test.ts`
- [x] T052 [P] [US3] Prueba de integración: la sesión expulsada recibe 401 `SESSION_EVICTED` con mensaje en español, y `evictedSessions` aparece en la respuesta de `/login` en `services/auth/tests/integration/session-evicted.test.ts`

### Implementation for User Story 3

- [x] T053 [US3] Ampliar el script Lua `create_session` para expulsar las más antiguas hasta quedar en 2, borrar sus hashes y dejar una marca `auth:evicted:{uid}:{sid}` (TTL 1 día) en `services/auth/src/infrastructure/redis/lua/create-session.lua` y `services/auth/src/infrastructure/redis/session-store.ts`
- [x] T054 [US3] Actualizar `auth-guard` para responder 401 `SESSION_EVICTED` cuando exista la marca, en `packages/shared/src/auth-guard.ts`
- [x] T055 [US3] Cerrar en el historial las sesiones expulsadas (`sessions.end_reason` = `limit_exceeded`, `sessions.ended_at`) y registrar `session_evicted` desde `services/auth/src/application/use-cases/login.ts`
- [x] T056 [P] [US3] Documentar la marca `auth:evicted` en `specs/001-modulo-autenticacion/contracts/redis-and-events.md`

**Checkpoint**: US3 funciona sin romper US1 ni US2

---

## Phase 6: User Story 4 - Recuperación de contraseña (Priority: P2)

**Goal**: recuperar la contraseña por correo y cerrar todas las sesiones al cambiarla.

**Independent Test**: solicitar recuperación, usar el enlace, cambiar la contraseña, iniciar con la nueva y comprobar que las sesiones previas quedaron cerradas.

> **Nota de revisión (hallazgo 5, MEDIUM)**: `findByEmail`/`findById` leen de la réplica. Con retraso de replicación, tras un cambio de contraseña la réplica podría aceptar la contraseña anterior (y dar `ev` desactualizado). En esta fase: leer del primario en las consultas de autenticación y registrar la decisión en un ADR (`docs/adr/`).

### Tests for User Story 4 ⚠️

- [x] T057 [P] [US4] Pruebas unitarias de `forgot-password` (respuesta idéntica exista o no la cuenta, un nuevo token invalida los anteriores) y `reset-password` (1 h de vigencia, un solo uso, cierra todas las sesiones, política de contraseña) en `services/auth/tests/unit/application/password-recovery.test.ts`
- [x] T058 [P] [US4] Prueba de integración de `POST /password/forgot` y `POST /password/reset` (202, 204, 400, 410, 429) en `services/auth/tests/integration/password-recovery.test.ts`

### Implementation for User Story 4

- [x] T059 [P] [US4] Añadir `revokeAll(userId)` al `SessionStore` en `services/auth/src/infrastructure/redis/session-store.ts` y su cierre en el historial (`sessions.end_reason` = `password_reset`)
- [x] T060 [US4] Implementar los casos de uso `forgot-password` y `reset-password` en `services/auth/src/application/use-cases/` (token de tipo `reset_password`, `data-model.md` `email_tokens.type`, `email_tokens.expires_at`)
- [x] T061 [US4] Implementar esquemas y rutas en `services/auth/src/http/{schemas/password.ts,routes/password.routes.ts}`, con eventos `password_reset_requested` y `password_reset_done` en `AuditLog`

**Checkpoint**: US4 funciona de forma independiente

---

## Phase 7: User Story 5 - Protección contra fuerza bruta (Priority: P2)

**Goal**: 5 fallos en un minuto bloquean 15 min por IP y por cuenta.

**Independent Test**: provocar 5 fallos en un minuto y comprobar que el sexto intento (aun con contraseña correcta) recibe 429 con `Retry-After`, y que el acceso se restablece al terminar el bloqueo.

> **Nota de revisión (hallazgo 6, MEDIUM)**: `POST /register` no tiene límite y permite enviar correos a terceros, enumerar cuentas por el 409 y saturar la cola de argon2 (`openapi.yaml` ya declara su 429). En esta fase: limitar `/register` por IP y comprobar el bloqueo **antes** de calcular argon2 en `login`; así el tráfico anónimo no agota la cola.

### Tests for User Story 5 ⚠️

- [x] T062 [P] [US5] Pruebas unitarias de `login` con `LoginThrottle` falso (bloqueo por cuenta, por IP, cuenta inexistente se comporta igual, un login correcto reinicia solo el contador de la cuenta) en `services/auth/tests/unit/application/login-throttle.test.ts`
- [x] T063 [P] [US5] Prueba de integración del adaptador Redis (ventana de 60 s, bloqueo de 900 s con TTL configurable para la prueba) en `services/auth/tests/integration/login-throttle.redis.test.ts`
- [x] T064 [P] [US5] Prueba de integración de `POST /login`: 5 fallos → 429 con `Retry-After`, mensaje sin revelar si la cuenta existe en `services/auth/tests/integration/brute-force.test.ts`

### Implementation for User Story 5

- [x] T065 [US5] Implementar `LoginThrottle` en Redis (claves `auth:fail:*` y `auth:lock:*` con hash SHA-256 del correo normalizado, según `contracts/redis-and-events.md`) en `services/auth/src/infrastructure/redis/login-throttle.ts`
- [x] T066 [US5] Integrar la verificación de bloqueo **antes** de consultar la base de datos o calcular argon2 en `services/auth/src/application/use-cases/login.ts`, devolviendo 429 con `Retry-After` desde `services/auth/src/http/routes/session.routes.ts`
- [x] T067 [US5] Registrar el evento `login_blocked` en `AuditLog` (`login_failed` ya lo registra US2) (`data-model.md` `security_events.type`)

**Checkpoint**: US5 funciona de forma independiente

---

## Phase 8: User Story 7 - Roles de cuenta (Priority: P2)

**Goal**: roles estudiante, docente y Dirección; solo la Dirección asigna roles y consulta los eventos de seguridad (FR-023, SC-010); la primera cuenta Dirección se crea por seed.

**Independent Test**: arrancar con las variables de seed, iniciar sesión como Dirección, asignar rol docente a una cuenta, comprobar el cambio registrado y el rol en el nuevo token, y consultar sus eventos de seguridad filtrados por usuario, tipo y fecha.

### Tests for User Story 7 ⚠️

- [x] T068 [P] [US7] Pruebas unitarias de `change-role` (solo Dirección, cuenta inexistente, mismo rol, registro de quién y cuándo) y `seed-director` (idempotente, correo ya verificado, sin variables solo advierte) en `services/auth/tests/unit/application/roles.test.ts`
- [x] T069 [P] [US7] Prueba de integración de `PUT /users/{userId}/role` (200, 400, 401, 403, 404) y del seed al arrancar en `services/auth/tests/integration/roles.test.ts`
- [x] T070 [P] [US7] Pruebas unitarias de `list-security-events` (solo Dirección, filtros por usuario, tipo y rango de fechas, paginación por cursor) en `services/auth/tests/unit/application/list-security-events.test.ts`
- [x] T071 [P] [US7] Prueba de integración de `GET /security-events` (200 con filtros combinados y paginación, 400 con filtros inválidos, 401, 403 para estudiante y docente) en `services/auth/tests/integration/security-events.test.ts`

### Implementation for User Story 7

- [x] T072 [P] [US7] Implementar el repositorio de cambios de rol en `services/auth/src/infrastructure/prisma/role-change-repository.ts` (`data-model.md` `role_changes.from_role`, `role_changes.to_role`, `role_changes.changed_by`)
- [x] T073 [US7] Implementar los casos de uso `change-role` y `seed-director` en `services/auth/src/application/use-cases/` y ejecutar el seed al arrancar desde `services/auth/src/main.ts` (no registrar la contraseña en logs)
- [x] T074 [US7] Implementar el middleware `requireRole` y la ruta `PUT /users/{userId}/role` en `services/auth/src/http/{middleware/require-role.ts,routes/admin.routes.ts}`, validando `params` (uuid) y `body` (rol) con los esquemas Zod de `services/auth/src/http/schemas/admin.ts`, con evento `role_changed` en `AuditLog` (`data-model.md` `security_events.type`)
- [x] T075 [P] [US7] Implementar `SecurityEventRepository` (consulta paginada con filtros, por el cliente `read` con respaldo al primario; `data-model.md` `security_events.type`, `security_events.ip`, `security_events.request_id`, `security_events.created_at`) en `services/auth/src/infrastructure/prisma/security-event-repository.ts`
- [x] T076 [US7] Implementar el caso de uso `list-security-events` y la ruta `GET /security-events` (solo Dirección) en `services/auth/src/application/use-cases/list-security-events.ts` y `services/auth/src/http/routes/admin.routes.ts`, con esquema Zod de `query` (`userId`, `type`, `from`, `to`, `limit` ≤ 100, `cursor`) en `services/auth/src/http/schemas/admin.ts`

**Checkpoint**: US7 funciona; las rutas de administración quedan protegidas

---

## Phase 9: User Story 6 - Registro de sesiones y acceso sospechoso (Priority: P3)

**Goal**: guardar dispositivo e IP, marcar como sospechosos los accesos simultáneos desde países distintos y permitir a la Dirección consultarlos.

**Independent Test**: abrir dos sesiones de una cuenta con IP de países distintos dentro de 1 hora y comprobar que ambas quedan marcadas y visibles para la Dirección sin bloquear al usuario.

### Tests for User Story 6 ⚠️

- [x] T077 [P] [US6] Pruebas unitarias de la regla de acceso sospechoso (países distintos dentro de la ventana, IP privada o desconocida no marca, no bloquea) en `services/auth/tests/unit/domain/suspicious-access.test.ts`
- [x] T078 [P] [US6] Pruebas unitarias de `login` que marca ambas sesiones y de `list-sessions` (paginación por cursor) en `services/auth/tests/unit/application/suspicious-and-list-sessions.test.ts`
- [x] T079 [P] [US6] Prueba de integración del adaptador GeoIP con IP públicas conocidas en `services/auth/tests/integration/geoip.test.ts`
- [x] T080 [P] [US6] Prueba de integración de `GET /users/{userId}/sessions` (200, 401, 403, 404; muestra dispositivo, IP, fechas y marca) en `services/auth/tests/integration/list-sessions.test.ts`

### Implementation for User Story 6

- [x] T081 [P] [US6] Implementar la regla pura en `services/auth/src/domain/suspicious-access.ts` (ventana de 1 h configurable; `data-model.md` `sessions.suspicious`, `sessions.suspicious_at`)
- [x] T082 [P] [US6] Implementar `GeoLocator` con `geoip-lite` en `services/auth/src/infrastructure/geoip/geoip-lite-locator.ts` (`data-model.md` `sessions.country`)
- [x] T083 [US6] Marcar ambas sesiones en Redis y en el historial y registrar `session_suspicious` desde `services/auth/src/application/use-cases/login.ts`
- [x] T084 [US6] Implementar el caso de uso `list-sessions` (que invoca antes `reconcile-expired-sessions`), la consulta paginada con esquema Zod de `query` en `services/auth/src/http/schemas/admin.ts`, en `services/auth/src/infrastructure/prisma/session-history-repository.ts` y la ruta `GET /users/{userId}/sessions` en `services/auth/src/http/routes/admin.routes.ts` (solo Dirección)

**Checkpoint**: todas las historias funcionan de forma independiente

---

## Phase 10: Polish & Cross-Cutting Concerns

**Purpose**: mejoras transversales y verificación final

- [x] T085 [P] Actualizar `services/auth/Dockerfile` para ejecutar `prisma generate` y conservar los datos de `geoip-lite`, y añadir las variables de auth al servicio `auth` en `infra/docker-compose.yml`
- [x] T086 [P] Crear la prueba de contrato que valida `services/auth/openapi.yaml`, las respuestas reales de cada endpoint (14 rutas) y que toda ruta rechaza con 400 entradas inválidas en params, query o body en `services/auth/tests/integration/openapi-contract.test.ts`
- [x] T087 [P] Crear la prueba que comprueba que ningún log ni evento contiene contraseñas, tokens ni enlaces completos en `services/auth/tests/integration/no-secrets-in-logs.test.ts`
- [x] T088 [P] Crear el escenario de carga de 5 000 inicios de sesión por minuto (SC-002 y SC-003) en `tests/load/auth-login.js` y documentarlo en `tests/load/README.md`
- [x] T089 Ejecutar `pnpm lint`, `pnpm typecheck` y `pnpm -r --if-present run test:coverage`, y confirmar el umbral de 70 % en `domain` y `application`
- [x] T090 Verificar en una PR de prueba que el job `test` de `.github/workflows/ci.yml` ejecuta las pruebas unitarias con cobertura y las de integración con Testcontainers, y que **falla** si la cobertura de `domain` o `application` baja de 70 %
  - Verificado en la PR #1: el job `test` generó el cliente de Prisma, ejecutó 187 pruebas unitarias con cobertura y 151 de integración con Testcontainers, y pasó. La falla por cobertura < 70 % se comprobó con el mismo comando (`vitest --coverage` con un umbral superior sale con código 1); no se subió una PR con cobertura baja a propósito.
- [x] T091 Ejecutar la validación de `specs/001-modulo-autenticacion/quickstart.md` de principio a fin contra el gateway
- [x] T092 **Verificar la conexión de Prisma con PgBouncer usando la documentación vigente de Prisma**: confirmar la versión actual y la forma de configurar el adaptador y PgBouncer en modo transacción (variables `DATABASE_URL` y `DIRECT_URL`), ajustar `services/auth/prisma/schema.prisma` y `services/auth/src/infrastructure/prisma/client.ts` si hace falta, ejecutar `prisma migrate deploy` y la suite de integración a través del PgBouncer de `infra/docker-compose.yml`, y registrar el resultado y las fuentes consultadas en `specs/001-modulo-autenticacion/research.md` (R-10)

### Notas de revisión diferidas a la fase de pulido (hallazgos LOW de la revisión de código)

Resueltas en esta fase:

- [x] **#10** `Cache-Control: no-store`, `Pragma: no-cache` en `/login`, `/refresh` y `/me`, y `X-Content-Type-Options: nosniff` en todas las respuestas.
- [x] **#11** `PUBLIC_WEB_URL` es obligatoria con `NODE_ENV=production`.
- [x] **#12** `deviceLabel` elimina caracteres de control, de formato y separadores de línea Unicode (la UI sigue debiendo escapar).
- [x] **#13** `login` revoca la sesión y cierra su historial si algo falla tras crearla; la auditoría de `login_ok` y la marca de acceso sospechoso toleran fallos.
- [x] **#14** Rotación de claves JWT: `JWT_PREVIOUS_PUBLIC_KEY` + `JWT_PREVIOUS_KEY_ID` se publican en el JWKS.
- [x] **#15** `openapi.yaml`: 400 en `/refresh` y 503 (`ServiceUnavailable`) en las rutas con `auth-guard`.
- [x] **#16** `auth-guard` acepta el esquema `Bearer` sin distinguir mayúsculas.
- [x] **#18** Ayudante tipado `validated(res, 'query' | 'params', schema)` en `http/middleware/validate.ts`, usado por las rutas de administración.
- [x] **#19** `foundation.test.ts`: la aserción trivial se sustituyó por una de comportamiento (lectura por el cliente `read` tras escribir).

Aceptada sin cambio:

- **#17** Diferencias de tiempo entre cuenta existente y no existente en `/register` y `/verify-email/resend`: el límite por IP de `/register` (hallazgo 6, US5) y el de 3 solicitudes por hora en el reenvío acotan lo que un atacante puede medir. Un tiempo constante exigiría calcular argon2 aunque el correo exista, lo que agravaría la carga de CPU que se quiere proteger.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sin dependencias.
- **Foundational (Phase 2)**: depende de Setup y BLOQUEA todas las historias.
- **Historias (Phase 3 a 9)**: dependen de Foundational. Orden por prioridad: US1 → US2 (P1), luego US3, US4, US5, US7 (P2) y US6 (P3).
- **Polish (Phase 10)**: depende de las historias deseadas. La verificación de Prisma con PgBouncer va **al final**: la Fase 2 usa la configuración conocida y esa tarea la confirma o corrige.

### User Story Dependencies

- **US1**: tras Foundational; sin dependencias de otras historias.
- **US2**: tras Foundational; usa el repositorio de usuarios de US1 (para tener cuentas con las que iniciar sesión).
- **US3**: depende de US2 (amplía el inicio de sesión y el script Lua).
- **US4**: depende de US1 (tokens de correo) y de US2 (cierre de sesiones).
- **US5**: depende de US2 (flujo de login).
- **US7**: depende de US2 (autenticación de la Dirección).
- **US6**: depende de US2 y de US7 (`requireRole` para la consulta de sesiones).

### Within Each User Story

- Las pruebas se escriben primero y MUST fallar antes de implementar.
- Dominio y puertos → adaptadores → casos de uso → rutas HTTP → auditoría.
- La historia debe cerrar su checkpoint antes de pasar a la siguiente prioridad.

### Parallel Opportunities

- En Setup: todas las tareas [P] tras la primera.
- En Foundational: todas las pruebas [P] y la mayoría de tareas de implementación [P] (puertos, fakes, config, request-id).
- En cada historia: todas las pruebas [P] a la vez y luego los adaptadores [P].
- Tras US2, US3, US4, US5 y US7 pueden avanzar en paralelo entre personas distintas (US3 y US5 tocan `login.ts`, así que sus cambios se integran en orden).

---

## Parallel Example: User Story 1

```bash
# Pruebas de US1 en paralelo (deben fallar primero):
Task: "Pruebas unitarias de register en services/auth/tests/unit/application/register.test.ts"
Task: "Pruebas unitarias de verify-email en services/auth/tests/unit/application/verify-email.test.ts"
Task: "Prueba de integración en services/auth/tests/integration/register-verify.test.ts"

# Adaptadores de US1 en paralelo:
Task: "PasswordHasher argon2id en services/auth/src/infrastructure/security/argon2-password-hasher.ts"
Task: "Repositorios en services/auth/src/infrastructure/prisma/"
Task: "RedisStreamEmailSender en services/auth/src/infrastructure/email/redis-stream-email-sender.ts"
```

---

## Implementation Strategy

### MVP First (US1 + US2)

1. Completar Setup y Foundational.
2. Completar US1 y US2 (ambas P1: sin inicio de sesión no hay uso, sin registro no hay cuentas).
3. **PARAR y VALIDAR**: quickstart pasos 1 a 3 y 8.
4. Desplegar o mostrar si procede.

### Incremental Delivery

1. Setup + Foundational → base lista.
2. US1 y US2 → MVP.
3. US3 → US5 → US4 → US7 (P2), cada una con su prueba independiente.
4. US6 (P3).
5. Polish y verificación final de Prisma con PgBouncer.

### Parallel Team Strategy

Con varias personas, tras Foundational y US2: una toma US3 y US5 (secuencial por `login.ts`), otra US4 y otra US7; después US6.

---

## Notes

- [P] = archivos distintos, sin dependencias pendientes.
- La etiqueta [Story] vincula la tarea con la spec.
- Verificar que las pruebas fallan antes de implementar.
- Commits en inglés con Conventional Commits y scope `auth` o `shared` (AGENTS.md), un commit por tarea o grupo lógico.
- Evitar: tareas vagas, conflictos en el mismo archivo y dependencias entre historias que rompan su independencia.

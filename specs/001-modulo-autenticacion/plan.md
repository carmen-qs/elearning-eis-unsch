# Implementation Plan: Módulo de Autenticación

**Branch**: `001-modulo-autenticacion` | **Date**: 2026-11-26 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/001-modulo-autenticacion/spec.md`

## Summary

Servicio `services/auth` sin estado que registra cuentas (estudiante por defecto), verifica
correo, inicia/cierra sesión, recupera contraseña y administra roles. Acceso con JWT RS256 de
15 min y refresh token de 7 días en cookie `httpOnly` con rotación. Las sesiones activas viven
en Redis (sorted set por usuario) y el límite de 2 se aplica de forma atómica con un script Lua.
La fuerza bruta se frena con contadores y bloqueos en Redis (por IP y por cuenta). Los demás
servicios validan el JWT con JWKS y comprueban en Redis que la sesión siga viva, sin llamar a
`auth`. Los datos persistentes (cuentas, tokens, historial de sesiones, auditoría) están en el
esquema PostgreSQL `auth`, vía PgBouncer. El correo sale por un puerto `EmailSender` con
adaptador a Redis Streams y adaptador falso.

## Technical Context

**Language/Version**: TypeScript 5.9 estricto, Node.js 22

**Primary Dependencies**: Express 5, Zod (validación), Prisma (ORM y migraciones), `argon2`
(argon2id), `jose` (RS256 y JWKS), `cookie-parser`, `ioredis` (vía `@eis/shared`), `geoip-lite`,
`pino` (vía `@eis/shared`)

**Storage**: PostgreSQL 16, esquema `auth` (por PgBouncer en modo transacción); Redis 7 para
sesiones, contadores, bloqueos y el stream de correo

**Testing**: Vitest (unitarias de `domain` y `application`, cobertura mínima 70 %); Supertest
con Testcontainers (PostgreSQL y Redis reales) para integración de cada endpoint

**Target Platform**: contenedor Linux (Node 22 alpine) detrás de nginx; instancias idénticas y
sin estado

**Project Type**: web-service (un servicio del monorepo)

**Performance Goals**: 5 000 inicios de sesión por minuto (~85/s) con p95 < 3 s; p95 < 1 s en
carga normal

**Constraints**: ninguna información de sesión en memoria de instancia; secretos solo por
variables de entorno; límite de 2 sesiones sin condiciones de carrera; invalidar una sesión en
< 5 s en todo el sistema

**Scale/Scope**: miles de cuentas con picos de inscripción; 14 endpoints; 7 historias de usuario

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principio          | Cumplimiento                                                                                                                                     | Estado                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| I. Sin estado      | Sesiones, contadores y bloqueos en Redis; ninguna sesión en memoria de la instancia                                                              | Cumple                                             |
| II. Hexagonal      | `domain` sin dependencias; puertos `EmailSender`, `GeoLocator`, `Clock`, repositorios y almacén de sesiones, cada uno con adaptador real y falso | Cumple                                             |
| III. Spec primero  | Spec aprobada; este plan precede a las tareas y al código                                                                                        | Cumple                                             |
| IV. Prueba primero | Vitest ≥ 70 % en `domain` y `application` y Supertest en cada endpoint; tareas ordenan prueba antes que implementación                           | Cumple                                             |
| V. Contratos       | `services/auth/openapi.yaml` completo, entregado con este plan                                                                                   | Cumple                                             |
| VI. Datos          | Esquema `auth`, migraciones versionadas, PgBouncer. Lecturas por caché y réplica configurable (`DATABASE_REPLICA_URL`, opcional)                 | Cumple con justificación (ver Complexity Tracking) |
| VII. Seguridad     | argon2id, JWT de 15 min, Zod en toda entrada, tokens con hash, sin secretos en el repo                                                           | Cumple                                             |
| VIII. UX           | Mensajes y correos en español; la UI web queda fuera de este plan                                                                                | Cumple (alcance del servicio)                      |
| IX. Observabilidad | Logs JSON con id de petición (middleware nuevo en `@eis/shared`) y `GET /health`                                                                 | Cumple                                             |
| X. Simplicidad     | Una sola dependencia de estado adicional (Redis, ya en la infraestructura); GeoIP local sin costo                                                | Cumple                                             |

**Re-evaluación tras el diseño (Fase 1)**: sin violaciones nuevas. Dos decisiones no pedidas
expresamente, sino derivadas de la spec, están justificadas en `research.md` (R-03 revocación
inmediata y R-08 historial de sesiones en PostgreSQL).

## Project Structure

### Documentation (this feature)

```text
specs/001-modulo-autenticacion/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── README.md              # enlaza a services/auth/openapi.yaml
│   ├── token-claims.md        # JWT, cookie y JWKS
│   └── redis-and-events.md    # claves de Redis y evento de correo
└── tasks.md                   # lo genera /speckit-tasks
```

### Source Code (repository root)

```text
services/auth/
├── openapi.yaml
├── prisma/
│   ├── schema.prisma          # esquema "auth"
│   └── migrations/
├── src/
│   ├── domain/                # entidades y reglas puras
│   │   ├── user.ts  role.ts  session.ts  email-token.ts
│   │   ├── password-policy.ts  email-normalizer.ts  suspicious-access.ts
│   │   └── errors.ts
│   ├── application/
│   │   ├── ports/             # UserRepository, SessionStore, LoginThrottle, PasswordHasher,
│   │   │                      # TokenService, EmailSender, GeoLocator, Clock, AuditLog,
│   │   │                      # SecurityEventRepository
│   │   └── use-cases/         # register, verify-email, resend-verification, login, logout,
│   │                          # refresh, forgot-password, reset-password, change-role,
│   │                          # list-sessions, list-security-events, reconcile-expired-sessions,
│   │                          # get-me, seed-director
│   ├── infrastructure/
│   │   ├── prisma/            # repositorios
│   │   ├── redis/             # session-store (Lua), login-throttle, email-stream
│   │   ├── security/          # argon2, jose (RS256), hash de tokens
│   │   ├── geoip/             # geoip-lite
│   │   ├── clock/             # SystemClock (el falso vive en tests/support)
│   │   ├── email/             # RedisStreamEmailSender, FakeEmailSender
│   │   └── config.ts          # variables de entorno validadas con Zod
│   ├── http/
│   │   ├── app.ts  routes/  schemas/  middleware/  # auth, rol, id de petición
│   └── main.ts
├── tests/
│   ├── unit/                  # domain y application (adaptadores falsos)
│   └── integration/           # Supertest + Testcontainers
└── vitest.config.ts           # umbral de cobertura 70 % en domain y application (falla el CI)

.github/workflows/ci.yml       # jobs: verify (lint, typecheck) y test (cobertura + integración)

packages/shared/src/
├── request-id.ts              # middleware de id de petición (nuevo)
└── auth-guard.ts              # valida JWT (JWKS) + sesión viva en Redis (nuevo)

.gitattributes                 # marca .specify/, .claude/, .agents/ como linguist-vendored
```

**Structure Decision**: el módulo vive íntegro en `services/auth` con la arquitectura hexagonal
del monorepo. Solo dos piezas transversales van a `packages/shared`, porque los demás servicios
las necesitan para validar tokens y registrar logs de forma uniforme.

## Complexity Tracking

| Violation                                                    | Why Needed                                        | Simpler Alternative Rejected Because                                                                                            |
| ------------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Soporte de réplica de lectura (opcional)                     | Principio VI exige leer de réplica y caché        | Usar siempre el primario incumple el principio; se deja desactivado por defecto en capas gratuitas y se activa con una variable |
| Comprobación de sesión viva en Redis por los demás servicios | Cumplir SC-008 (< 5 s) con JWT de 15 min          | Validar solo la firma dejaría sesiones cerradas válidas hasta 15 min                                                            |
| Historial de sesiones en PostgreSQL además de Redis          | FR-011 y FR-022 exigen consultar sesiones pasadas | Redis solo no es durable ni consultable por la Dirección                                                                        |

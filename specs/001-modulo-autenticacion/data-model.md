# Data Model: Módulo de Autenticación

Esquema PostgreSQL `auth`. Los identificadores son UUID. Las fechas son `timestamptz` en UTC.

## users

| Campo                  | Tipo                                | Reglas                                        |
| ---------------------- | ----------------------------------- | --------------------------------------------- |
| id                     | uuid                                | PK                                            |
| name                   | text                                | no vacío, ≤ 120 caracteres                    |
| email                  | text                                | único, normalizado (minúsculas, sin espacios) |
| password_hash          | text                                | argon2id                                      |
| role                   | enum `student`/`teacher`/`director` | por defecto `student`                         |
| email_verified_at      | timestamptz?                        | nulo = sin verificar                          |
| created_at, updated_at | timestamptz                         |                                               |

## email_tokens

| Campo      | Tipo                                 | Reglas           |
| ---------- | ------------------------------------ | ---------------- |
| id         | uuid                                 | PK               |
| user_id    | uuid                                 | FK users, índice |
| type       | enum `verify_email`/`reset_password` |                  |
| token_hash | text                                 | único, SHA-256   |
| expires_at | timestamptz                          | 24 h o 1 h       |
| used_at    | timestamptz?                         | un solo uso      |
| created_at | timestamptz                          |                  |

**Transiciones**: emitido → usado | vencido | invalidado (por uno más nuevo del mismo tipo).

## sessions (historial)

| Campo         | Tipo                                                                     | Reglas                                 |
| ------------- | ------------------------------------------------------------------------ | -------------------------------------- |
| id            | uuid                                                                     | PK; es el `sid` del JWT                |
| user_id       | uuid                                                                     | FK users, índice (user_id, created_at) |
| device        | text                                                                     | User-Agent normalizado, ≤ 255          |
| ip            | inet                                                                     |                                        |
| country       | text?                                                                    | ISO 3166, nulo si se desconoce         |
| created_at    | timestamptz                                                              |                                        |
| ended_at      | timestamptz?                                                             |                                        |
| end_reason    | enum? `logout`/`limit_exceeded`/`password_reset`/`expired`/`token_reuse` |                                        |
| suspicious    | boolean                                                                  | por defecto falso                      |
| suspicious_at | timestamptz?                                                             |                                        |

**Cierre por expiración**: lo escribe `reconcile-expired-sessions` (research R-14).

**Invariante**: por usuario, a lo sumo 2 sesiones sin `ended_at` y vigentes (lo hace cumplir
Redis, ver contratos).

## role_changes

| Campo              | Tipo        | Reglas               |
| ------------------ | ----------- | -------------------- |
| id                 | uuid        | PK                   |
| target_user_id     | uuid        | FK users             |
| changed_by         | uuid        | FK users (Dirección) |
| from_role, to_role | enum        | distintos            |
| created_at         | timestamptz |                      |

## security_events

| Campo      | Tipo        | Reglas                                                                                                                                                                                                         |
| ---------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id         | uuid        | PK                                                                                                                                                                                                             |
| type       | text        | `register`, `login_ok`, `login_failed`, `login_blocked`, `logout`, `session_evicted`, `session_suspicious`, `password_reset_requested`, `password_reset_done`, `email_verified`, `role_changed`, `token_reuse` |
| user_id    | uuid?       | nulo si la cuenta no existe                                                                                                                                                                                    |
| ip         | inet        |                                                                                                                                                                                                                |
| request_id | text        |                                                                                                                                                                                                                |
| metadata   | jsonb       | nunca contraseñas ni tokens                                                                                                                                                                                    |
| created_at | timestamptz | índice (user_id, created_at) y (type, created_at)                                                                                                                                                              |

## Estado efímero (Redis)

Sesión activa, contadores de intentos, bloqueos y límites de reenvío no van a PostgreSQL. Ver
[contracts/redis-and-events.md](contracts/redis-and-events.md). El "intento de inicio de sesión"
de la spec se materializa como contador en Redis y como evento `login_failed`.

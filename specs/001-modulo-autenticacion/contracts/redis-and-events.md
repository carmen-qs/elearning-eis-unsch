# Claves de Redis y eventos

Todas las claves de un usuario comparten el hash tag `{uid}` (las llaves son literales: p. ej.
`auth:session:{<uuid>}:<sid>`) para ser compatibles con Redis Cluster. Las funciones
`sessionKey` y `sessionsKey` de `@eis/shared` construyen estas claves; `auth-guard` y `auth`
usan las mismas.

| Clave                                | Tipo                                | TTL                         | Uso                                                                                                      |
| ------------------------------------ | ----------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------- |
| `auth:sessions:{uid}`                | ZSET (sid, puntaje = created_at ms) | 30 d                        | sesiones activas; máximo 2                                                                               |
| `auth:session:{uid}:{sid}`           | HASH                                | 7 d (deslizante), tope 30 d | `refreshHash`, `prevRefreshHash`, `rotatedAt`, `ip`, `country`, `device`, `createdAt`, `suspicious`      |
| `auth:evicted:{uid}:{sid}`           | cadena (`1`)                        | 1 d                         | marca de sesión expulsada por el límite de 2; hace que el guard y `/refresh` respondan `SESSION_EVICTED` |
| `auth:fail:ip:{ip}`                  | contador                            | 60 s                        | intentos fallidos por IP                                                                                 |
| `auth:fail:acct:{sha256(email)}`     | contador                            | 60 s                        | intentos fallidos por cuenta                                                                             |
| `auth:lock:ip:{ip}`                  | cadena                              | 900 s                       | IP bloqueada                                                                                             |
| `auth:lock:acct:{sha256(email)}`     | cadena                              | 900 s                       | cuenta bloqueada                                                                                         |
| `auth:resend:{tipo}:{sha256(email)}` | contador                            | 1 h                         | límite de reenvíos (3 por hora)                                                                          |

## Script Lua `create_session`

Aplica el límite de 2 sesiones activas de forma atómica (FR-009, FR-010): Redis ejecuta el script
sin intercalar otras órdenes, así que inicios de sesión simultáneos de una cuenta se serializan.

- **Claves**: `auth:sessions:{uid}` (ZSET) y `auth:session:{uid}:{sid}` (HASH nuevo).
- **Argumentos**: `sid`, TTL de la sesión, máximo (2), prefijos de sesión y de marca, TTL de la
  marca y los campos del hash.
- **Pasos atómicos**:
  1. Quitar del ZSET los `sid` cuyo hash ya venció por TTL.
  2. `ZADD` con el reloj de Redis (microsegundos) como puntaje, `HSET` y `EXPIRE` de la sesión.
  3. Mientras `ZCARD` > máximo: `ZPOPMIN` (la más antigua), leer su `device` y `createdAt`,
     `DEL` de su hash y `SET auth:evicted:{uid}:{sid} 1 EX 86400`.
- **Salida**: lista plana `[sid, device, createdAt, ...]` de las sesiones expulsadas, para avisar al
  usuario y cerrar su historial en PostgreSQL (`limit_exceeded`).

## Stream `notifications:email`

`XADD notifications:email MAXLEN ~ 10000 * ...` con los campos:

| Campo       | Valor                                                                       |
| ----------- | --------------------------------------------------------------------------- |
| `type`      | `verify_email` o `reset_password`                                           |
| `to`        | correo del destinatario                                                     |
| `name`      | nombre de la cuenta                                                         |
| `link`      | enlace con el token en claro (nunca registrar en logs)                      |
| `expiresAt` | ISO 8601                                                                    |
| `requestId` | id de la petición origen                                                    |
| `locale`    | `es` (idioma de la plantilla; la plantilla la aporta `notification-worker`) |

El consumidor (`notification-worker`) lee con un grupo de consumidores y confirma con `XACK`.

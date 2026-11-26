# Claves de Redis y eventos

Todas las claves de un usuario comparten el hash tag `{uid}` (las llaves son literales: p. ej.
`auth:session:{<uuid>}:<sid>`) para ser compatibles con Redis Cluster. Las funciones
`sessionKey` y `sessionsKey` de `@eis/shared` construyen estas claves; `auth-guard` y `auth`
usan las mismas.

| Clave                                | Tipo                                | TTL                         | Uso                                                                                                 |
| ------------------------------------ | ----------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------- |
| `auth:sessions:{uid}`                | ZSET (sid, puntaje = created_at ms) | 30 d                        | sesiones activas; máximo 2                                                                          |
| `auth:session:{uid}:{sid}`           | HASH                                | 7 d (deslizante), tope 30 d | `refreshHash`, `prevRefreshHash`, `rotatedAt`, `ip`, `country`, `device`, `createdAt`, `suspicious` |
| `auth:fail:ip:{ip}`                  | contador                            | 60 s                        | intentos fallidos por IP                                                                            |
| `auth:fail:acct:{sha256(email)}`     | contador                            | 60 s                        | intentos fallidos por cuenta                                                                        |
| `auth:lock:ip:{ip}`                  | cadena                              | 900 s                       | IP bloqueada                                                                                        |
| `auth:lock:acct:{sha256(email)}`     | cadena                              | 900 s                       | cuenta bloqueada                                                                                    |
| `auth:resend:{tipo}:{sha256(email)}` | contador                            | 1 h                         | límite de reenvíos (3 por hora)                                                                     |

## Script Lua `create_session`

- **Entrada**: clave del ZSET, prefijo de sesión, `sid`, `now`, máximo (2), TTL, campos del hash.
- **Pasos atómicos**: `ZADD`; `HSET` y `EXPIRE` de la sesión; mientras `ZCARD` > máximo, tomar
  el menor (`ZPOPMIN`), `DEL` de su hash y acumularlo.
- **Salida**: lista de `sid` expulsados (para avisar y cerrar su historial en PostgreSQL).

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

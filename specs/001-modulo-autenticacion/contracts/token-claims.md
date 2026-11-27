# Tokens, cookie y JWKS

## JWT de acceso (RS256, 15 min)

Cabecera: `alg=RS256`, `kid=<id de clave>`.

| Claim        | Significado                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `iss`        | `eis-unsch-auth`                                                                                                                                                         |
| `aud`        | `eis-unsch`                                                                                                                                                              |
| `sub`        | id de la cuenta (uuid)                                                                                                                                                   |
| `sid`        | id de la sesión (uuid)                                                                                                                                                   |
| `role`       | `student`, `teacher` o `director`                                                                                                                                        |
| `ev`         | `true` si el correo está verificado                                                                                                                                      |
| `name`       | nombre de la cuenta (≤ 120 caracteres; lo copian otros servicios; un cambio tarda hasta 15 min en reflejarse; los tokens emitidos antes de su introducción no lo llevan) |
| `iat`, `exp` | emisión y vencimiento (15 min)                                                                                                                                           |

## Refresh token

- Token opaco de 32 bytes aleatorios en base64url; se guarda solo su hash SHA-256.
- Valor de la cookie: `uid.sid.token`. El uid y el sid permiten ubicar la sesión en Redis sin
  buscar por token; solo `token` es secreto.
- Cookie `refresh_token`: `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api/auth`,
  `Max-Age=604800`.
- Cada `POST /refresh` lo rota. Reutilizar uno ya rotado cierra la sesión, salvo dentro de la
  **ventana de gracia de 10 s** posterior a la rotación (varias pestañas): se emite un token de
  acceso sin rotar de nuevo y sin `Set-Cookie`.

## Validación en otros servicios (`@eis/shared` `auth-guard`)

1. Obtener JWKS de `/api/auth/.well-known/jwks.json` (caché local de 10 min).
2. Verificar firma, `iss`, `aud` y `exp`.
3. `EXISTS auth:session:{sub}:{sid}` en Redis; si no existe, responder 401.
4. Exponer `sub`, `sid`, `role` y `ev` a la petición.

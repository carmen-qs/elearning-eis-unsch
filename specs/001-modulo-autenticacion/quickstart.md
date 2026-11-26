# Quickstart: validar el módulo de autenticación

## Prerrequisitos

- `pnpm install`, `cp .env.example .env` y llenar `JWT_PRIVATE_KEY`/`JWT_PUBLIC_KEY` (par RSA
  de desarrollo generado localmente, nunca versionado) y las variables `SEED_DIRECTOR_*`.
- `pnpm infra:up` (Postgres, PgBouncer, Redis, nginx). Lee el `.env` de la raíz (`--env-file`).
- Migraciones (usan `DIRECT_URL`, conexión directa sin PgBouncer; exporta antes el `.env`):
  `set -a; . ./.env; set +a; pnpm --filter @eis/auth prisma:migrate`.
- Servicio en el host: `pnpm --filter @eis/auth dev`; o **en contenedor** (verificado):
  `NGINX_TEMPLATE=apps docker compose --env-file .env -f infra/docker-compose.yml --profile apps up -d --build auth nginx`.
  Con `http://localhost` pon `COOKIE_SECURE=false` en tu `.env` (la cookie `Secure` no viaja por http).

## Pruebas automáticas

```bash
pnpm --filter @eis/auth test              # unitarias + cobertura ≥ 70 % en domain/application
pnpm --filter @eis/auth test:integration  # Supertest + Testcontainers (requiere Docker)
```

## Recorrido manual (vía gateway en :8080)

1. **Registro** `POST /api/auth/register` → 201, cuenta `student` sin verificar.
2. **Verificación**: leer el evento del stream `notifications:email` y llamar a
   `POST /api/auth/verify-email` con el token → 204.
3. **Login** `POST /api/auth/login` → access token en JSON y cookie `refresh_token`.
4. **Límite**: iniciar sesión tres veces; la primera sesión recibe 401 `SESSION_EVICTED` y la
   tercera respuesta lista `evictedSessions`.
5. **Fuerza bruta**: 5 logins fallidos en 1 min → 429 con `Retry-After: 900`; el sexto con
   contraseña correcta también. El bloqueo es **por IP** además de por cuenta: haz este paso al
   final, o borra `auth:lock:*` en Redis de desarrollo. Una cabecera `X-Forwarded-For` inventada
   (y rotada en cada intento) no lo evade: nginx la sobrescribe con la IP real.
6. **Recuperación**: `POST /api/auth/password/forgot` y luego `/password/reset`; las sesiones
   previas quedan cerradas.
7. **Roles**: con el token del seed Dirección, `PUT /api/auth/users/{id}/role`.
8. **JWKS**: `GET /api/auth/.well-known/jwks.json`.
9. **Eventos de seguridad**: con el token de Dirección, `GET /api/auth/security-events?userId=<id>&type=login_failed&from=<fecha>`.

## Resultado de la última validación

Recorrido completo contra el gateway con auth en contenedor (imagen construida con
`services/auth/Dockerfile`, PgBouncer en modo transacción, Redis y nginx del compose), sin fallos:
registro 201/409, verificación 204/410, login con cookie, límite de 2 sesiones (la primera recibe
`SESSION_EVICTED`), recuperación (202 igual con cuenta inexistente; el reset cierra las sesiones),
rol por la Dirección sembrada, JWKS solo con claves públicas, eventos y sesiones filtrados, y el
bloqueo 429 con `Retry-After: 900` tras 5 fallos con `X-Forwarded-For` falsa y rotada.

## Resultado esperado

Los códigos y cuerpos coinciden con [`openapi.yaml`](../../services/auth/openapi.yaml).
Los criterios SC-003 y SC-004 se miden con los escenarios de `tests/load`.

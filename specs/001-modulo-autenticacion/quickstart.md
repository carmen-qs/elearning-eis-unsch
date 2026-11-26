# Quickstart: validar el módulo de autenticación

## Prerrequisitos

- `pnpm install`, `cp .env.example .env` y llenar `JWT_PRIVATE_KEY`/`JWT_PUBLIC_KEY` (par RSA
  de desarrollo generado localmente, nunca versionado) y las variables `SEED_DIRECTOR_*`.
- `pnpm infra:up` (Postgres, PgBouncer, Redis, nginx).
- `pnpm --filter @eis/auth prisma migrate deploy` (usa `DIRECT_URL`).
- `pnpm --filter @eis/auth dev`.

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
4. **Límite**: iniciar sesión tres veces; la primera sesión recibe 401 `session_evicted` y la
   tercera respuesta lista `evictedSessions`.
5. **Fuerza bruta**: 5 logins fallidos en 1 min → 429 con `Retry-After`; el sexto con
   contraseña correcta también.
6. **Recuperación**: `POST /api/auth/password/forgot` y luego `/password/reset`; las sesiones
   previas quedan cerradas.
7. **Roles**: con el token del seed Dirección, `PUT /api/auth/users/{id}/role`.
8. **JWKS**: `GET /api/auth/.well-known/jwks.json`.
9. **Eventos de seguridad**: con el token de Dirección, `GET /api/auth/security-events?userId=<id>&type=login_failed&from=<fecha>`.

## Resultado esperado

Los códigos y cuerpos coinciden con [`openapi.yaml`](../../services/auth/openapi.yaml).
Los criterios SC-003 y SC-004 se miden con los escenarios de `tests/load`.

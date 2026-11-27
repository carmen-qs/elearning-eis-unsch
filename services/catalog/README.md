# catalog

Catálogo de cursos: consulta pública, gestión del docente, autorización de la Dirección y reseñas.
Diseño en [`specs/002-catalogo-cursos/`](../../specs/002-catalogo-cursos/) y contrato en
[`openapi.yaml`](openapi.yaml). Servicio sin estado (principio I): el estado está en PostgreSQL
(esquema `catalog`, por PgBouncer) y Redis.

## Estado de la implementación

Fase base lista (arnés, esquema, outbox, relé, purga del borde y `GET /health`). Las rutas de cada
historia se agregan por fases (ver `specs/002-catalogo-cursos/tasks.md`).

## Variables de entorno

Ver la sección `catalog` de [`.env.example`](../../.env.example). Sin valores por defecto para
secretos; `AUTH_JWKS_URL` apunta al JWKS público de `auth`.

## Comandos

```bash
pnpm --filter @eis/catalog dev                  # servicio en el puerto 3002
pnpm --filter @eis/catalog test:coverage        # unitarias; umbral de 70 % en domain y application
pnpm --filter @eis/catalog test:integration     # Testcontainers: PostgreSQL y Redis
pnpm --filter @eis/catalog test:integration:pgbouncer
pnpm --filter @eis/catalog prisma:migrate       # migraciones (DIRECT_URL, sin PgBouncer)
```

## Categorías iniciales

La Dirección administra las categorías por la API. Para sembrar la lista inicial de la Escuela
(idempotente; usa la conexión directa):

```bash
DIRECT_URL=postgresql://eis:***@localhost:5432/eis node services/catalog/scripts/seed-categories.mjs
```

## Outbox y relé (ADR-016)

Cada cambio de negocio inserta filas en `catalog.outbox` dentro de su transacción. Un relé en cada
instancia las procesa (invalidación de versiones de caché en Redis, purga del borde y eventos en
`catalog:events`). `CDN_PURGER=log` (por defecto) solo registra las purgas; el adaptador de
Cloudflare queda para cuando se active el borde.

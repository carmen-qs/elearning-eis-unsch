# Quickstart: validar el módulo de catálogo

Guía de validación de extremo a extremo. Los contratos están en
[`services/catalog/openapi.yaml`](../../services/catalog/openapi.yaml) y los datos en
[`data-model.md`](data-model.md). Todo sale por el gateway: `http://localhost:8080/api/catalog`.

## Requisitos previos

```bash
pnpm install
cp .env.example .env        # completar JWT_* con services/auth/scripts/generate-dev-keys.mjs
pnpm infra:up               # postgres, pgbouncer, redis, nginx
pnpm --filter @eis/auth prisma:migrate && pnpm --filter @eis/catalog prisma:migrate
pnpm --filter @eis/auth dev &   # puerto 3001 (emite los tokens y publica el JWKS)
pnpm --filter @eis/catalog dev & # puerto 3002
```

Variables propias (en `.env.example`, solo marcadores): `DATABASE_URL`, `DIRECT_URL`,
`DATABASE_REPLICA_URL` (opcional), `REDIS_URL`, `AUTH_JWKS_URL`, `PUBLIC_BASE_URL`,
`CACHE_TTL_SECONDS=300`, `EDGE_MAX_AGE=30`, `EDGE_S_MAXAGE=60`, `EDGE_SWR=120`,
`CDN_PURGER=log|noop`, `CDN_PURGE_MODE=url|tag`, `ENROLLMENT_CHECKER=redis`.

Tokens de prueba: una cuenta docente y la Dirección (`SEED_DIRECTOR_*` de `auth`), y una cuenta
estudiante, todas con correo verificado. `TEACHER`, `DIRECTOR` y `STUDENT` abajo son sus `accessToken`.

## 1. Flujo de negocio (US2 → US3 → US1)

```bash
B=http://localhost:8080/api/catalog
# Docente: crea el curso (borrador), define el temario y lo envía
curl -s -X POST $B/teacher/courses -H "Authorization: Bearer $TEACHER" -H 'content-type: application/json' \
  -d '{"title":"Bases de datos relacionales","description":"SQL desde cero","categoryId":"<id>","modality":"paid","priceCents":9900}'
curl -s -X PUT  $B/teacher/courses/<id>/syllabus -H "Authorization: Bearer $TEACHER" -H 'content-type: application/json' \
  -d '{"version":1,"sections":[{"title":"Introducción","lessons":[{"title":"Qué es SQL","durationSeconds":600}]}]}'
curl -s -X POST $B/teacher/courses/<id>/submit -H "Authorization: Bearer $TEACHER"
# Aún no es público: debe ser 404
curl -s -o /dev/null -w '%{http_code}\n' $B/courses/<slug>
# Dirección autoriza
curl -s -X POST $B/director/submissions/<submissionId>/approve -H "Authorization: Bearer $DIRECTOR"
# Ahora sí (el primer GET es MISS)
curl -si $B/courses/<slug> | grep -iE '^(HTTP|x-cache|cache-control|cache-tag)'
```

**Esperado**: 404 antes de autorizar; tras autorizar, 200 con
`Cache-Control: public, max-age=30, s-maxage=60, stale-while-revalidate=120` y `X-Cache: MISS`; el
segundo `GET` devuelve `X-Cache: HIT`.

## 2. Caché de dos niveles

| Comprobación                     | Cómo                                                                                                   | Esperado                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Acierto en el origen             | repetir `GET /courses?q=sql`                                                                           | `X-Cache: MISS` y luego `HIT`                                        |
| Invalidación al editar el título | `PATCH` del curso publicado y `GET` del detalle                                                        | `MISS` con el título nuevo                                           |
| Cambio sensible no se aplica     | `PATCH` con `priceCents: 4900` y `GET` público                                                         | el detalle sigue con `9900`; `pendingChange` visible para el docente |
| Cambio sensible aprobado         | `approve` del envío `change` y `GET`                                                                   | `4900` visible; el listado cambió (`MISS`)                           |
| Ocultar reseña                   | `PUT /reviews/{id}/visibility {"hidden":true,"reason":"..."}`                                          | el promedio y las reseñas se actualizan                              |
| Estampida                        | 200 peticiones simultáneas a un detalle recién invalidado                                              | 1 consulta a la base de datos (prueba de integración)                |
| Purga del borde                  | con `CDN_PURGER=log`, ver en el log `purga` con la URL del detalle y del listado conocido tras aprobar | línea de log presente                                                |

## 3. Lecturas y réplica

Con `DATABASE_REPLICA_URL` apuntando a un puerto sin servicio, el catálogo público sigue
respondiendo (respaldo al primario) y el log indica `réplica no disponible`.

## 4. Pruebas

```bash
pnpm --filter @eis/catalog test:coverage          # unitarias; umbral 70 % en domain y application
pnpm --filter @eis/catalog test:integration       # Testcontainers: Postgres + Redis
pnpm --filter @eis/catalog test:integration:pgbouncer
```

## 5. Carga (k6)

```bash
k6 run -e BASE_URL=http://localhost:8080/api/catalog tests/load/catalog-read.js
```

Reporta, además de los umbrales de SC-001 y SC-002, la tasa `cache_hit_rate` (proporción de
respuestas con `X-Cache: HIT`) y `edge_cacheable` (respuestas con `Cache-Control` público). Umbrales:
p95 < 1 s en carga normal, p95 < 2 s y < 1 % de errores con 5 000 visitantes virtuales, y
`cache_hit_rate > 0.95` tras el calentamiento.

## 6. Cloudflare (cuando se active)

1. Regla de caché para `/api/catalog/courses*` y `/api/catalog/categories`: _elegible para caché_ y
   _respetar el `Cache-Control` del origen_.
2. Implementar `CloudflareCdnPurger` (fuera de esta versión) y activarlo con `CDN_PURGER=cloudflare`,
   `CF_ZONE_ID` y `CF_API_TOKEN` por entorno (nunca en el repositorio).
3. Comprobar el encabezado `CF-Cache-Status: HIT` en la segunda petición y que una aprobación purga
   por URL (o por etiqueta con `CDN_PURGE_MODE=tag`).

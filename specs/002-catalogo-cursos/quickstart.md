# Quickstart: validar el módulo de catálogo

Guía de validación de extremo a extremo. Los contratos están en
[`services/catalog/openapi.yaml`](../../services/catalog/openapi.yaml) y los datos en
[`data-model.md`](data-model.md). Todo sale por el gateway: `http://localhost:8080/api/catalog`.

## Requisitos previos

Opción A: todo en contenedores (la que se validó de punta a punta):

```bash
pnpm install
cp .env.example .env     # JWT_*: node services/auth/scripts/generate-dev-keys.mjs; SEED_DIRECTOR_*: la Dirección inicial
pnpm infra:up            # postgres, pgbouncer, redis, nginx (NGINX_TEMPLATE=apps con infra:apps:up)
DIRECT_URL=postgresql://eis:***@localhost:5432/eis pnpm --filter @eis/auth prisma:migrate
DIRECT_URL=postgresql://eis:***@localhost:5432/eis pnpm --filter @eis/catalog prisma:migrate
pnpm infra:apps:up       # construye y levanta auth y catalog en contenedores
curl localhost:8080/api/catalog/health localhost:8080/api/auth/health   # {"status":"ok",…}
```

Opción B: servicios en el host: `pnpm --filter @eis/auth dev` (3001) y `pnpm --filter @eis/catalog dev`
(3002) con `pnpm infra:up` y `NGINX_TEMPLATE=dev`.

Variables propias (en `.env.example`, solo marcadores): `DATABASE_URL`, `DIRECT_URL`,
`DATABASE_REPLICA_URL` (opcional), `REDIS_URL`, `AUTH_JWKS_URL`, `PUBLIC_BASE_URL`,
`CACHE_TTL_SECONDS=300`, `EDGE_MAX_AGE=30`, `EDGE_S_MAXAGE=60`, `EDGE_SWR=120`,
`CDN_PURGER=log|noop`, `CDN_PURGE_MODE=url|tag`, `ENROLLMENT_CHECKER=redis`.

### Cuentas y datos de partida

Los tokens salen de `auth` (`POST /api/auth/login` → `accessToken`, con el claim `name`):

1. **Dirección**: la cuenta de `SEED_DIRECTOR_*` (se crea sola al arrancar `auth`).
2. **Docente**: registrar (`POST /api/auth/register`), verificar el correo (el enlace sale en el
   stream `notifications:email` de Redis: `redis-cli XREVRANGE notifications:email + - COUNT 1`) y
   pedir a la Dirección el rol: `PUT /api/auth/users/{id}/role {"role":"teacher"}`. **Hay que volver
   a iniciar sesión** para que el token traiga el rol nuevo.
3. **Estudiante**: registrar y verificar el correo.
4. **Categorías**: la Dirección las crea con `POST /api/catalog/categories {"name":"Bases de Datos"}`
   (o `node services/catalog/scripts/seed-categories.mjs` para la lista inicial).

`TEACHER`, `DIRECTOR` y `STUDENT` abajo son esos `accessToken`.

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
# Dirección: bandeja y autorización
curl -s $B/director/submissions -H "Authorization: Bearer $DIRECTOR"
curl -s -X POST $B/director/submissions/<submissionId>/approve -H "Authorization: Bearer $DIRECTOR"
# Ahora sí (el primer GET es MISS)
curl -si $B/courses/<slug> | grep -iE '^(HTTP|x-cache|cache-control|cache-tag)'
```

**Esperado**: 404 antes de autorizar; tras autorizar, 200 con
`Cache-Control: public, max-age=30, s-maxage=60, stale-while-revalidate=120` y `X-Cache: MISS`; el
segundo `GET` devuelve `X-Cache: HIT`.

**Observado** (recorrido completo con auth y catalog en contenedores, 2026-11-27): 404 antes de
autorizar (`X-Cache: MISS`, y `HIT` en la repetición: caché negativa); **el detalle pasó de 404 a 200
146 ms después de autorizar**; un `PATCH` con título y precio cambió el título al instante y dejó el
precio como cambio pendiente (el público conservó `9900` hasta autorizarlo, luego `4900`); un
estudiante no inscrito recibió `403 NOT_ENROLLED`, el inscrito dejó su reseña (`201`), la segunda dio
`409 REVIEW_EXISTS`, y al ocultarla el público dejó de verla (total 0, promedio `null`); se publicaron
4 eventos en `catalog:events`. Inscribir al estudiante en desarrollo:
`REDIS_URL=… node services/catalog/scripts/dev-enroll.mjs <courseId> <userId>` (o
`redis-cli SADD catalog:dev:enrolled:<courseId> <userId>`).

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
ALLOW_LOAD_SEED=true DIRECT_URL=postgresql://eis:***@localhost:5432/eis node services/catalog/scripts/seed-load-courses.mjs 5000
DIRECT_URL=postgresql://eis:***@localhost:5432/eis node services/auth/scripts/seed-load-users.mjs 50
k6 run -e BASE_URL=http://localhost:8080/api/catalog tests/load/catalog-read.js
```

Reporta, además de los umbrales de SC-001 y SC-002, la tasa `cache_hit_rate` (proporción de
respuestas con `X-Cache: HIT`), `edge_cacheable` (respuestas con `Cache-Control` público) y la sonda
`auth_probe` de SC-003. Umbrales: p95 < 1 s en carga normal, p95 < 2 s y < 1 % de errores con 5 000
visitantes virtuales, y `cache_hit_rate > 0.95` tras el calentamiento.

**Medición de referencia** (5 000 cursos, 5 000 visitantes virtuales, una réplica de catalog, un
portátil de 4 núcleos): ver [`tests/load/README.md`](../../tests/load/README.md), sección
"Medición de referencia: catálogo". Resultado: tasa de aciertos 100 % tras el calentamiento, p95
normal 2,4 ms, p95 en el pico 213 ms y 0 % de errores; todos los umbrales se cumplen.

## 6. Cloudflare (cuando se active)

1. Regla de caché para `/api/catalog/courses*` y `/api/catalog/categories`: _elegible para caché_ y
   _respetar el `Cache-Control` del origen_.
2. Implementar `CloudflareCdnPurger` (fuera de esta versión) y activarlo con `CDN_PURGER=cloudflare`,
   `CF_ZONE_ID` y `CF_API_TOKEN` por entorno (nunca en el repositorio).
3. Comprobar el encabezado `CF-Cache-Status: HIT` en la segunda petición y que una aprobación purga
   por URL (o por etiqueta con `CDN_PURGE_MODE=tag`).

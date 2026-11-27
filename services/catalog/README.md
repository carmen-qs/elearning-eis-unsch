# catalog

Catálogo de cursos: consulta pública, gestión del docente, autorización de la Dirección y reseñas.
Diseño en [`specs/002-catalogo-cursos/`](../../specs/002-catalogo-cursos/) y contrato en
[`openapi.yaml`](openapi.yaml). Servicio sin estado (principio I): el estado está en PostgreSQL
(esquema `catalog`, por PgBouncer) y Redis.

## Estado de la implementación

- Fase base lista: arnés, esquema, outbox, relé, purga del borde y `GET /health`.
- **US1 lista** (consulta pública, sin sesión): `GET /categories`, `GET /courses` (búsqueda en español
  sin tildes, filtros, orden y paginación), `GET /courses/{slug}` y `GET /courses/{slug}/reviews`.
  Solo cursos publicados; uno que no lo está responde igual que uno inexistente (404).
- **US2 lista** (gestión del docente, con sesión de docente): `GET`/`POST /teacher/courses`,
  `GET`/`PATCH /teacher/courses/{id}`, `PUT …/syllabus`, `POST …/submit` y `…/withdraw`. En un curso
  publicado el título, la descripción, la categoría y el temario se publican de inmediato; precio,
  modalidad, ventana de acceso y porcentaje quedan como **cambio pendiente** hasta que la Dirección
  lo autorice (FR-013, opción B).
- **US3 lista** (Dirección): `GET /director/submissions` (bandeja, los más antiguos primero),
  `GET /director/courses/{id}` (curso completo con historial), `POST …/approve` y `…/reject` (motivo
  obligatorio), y `POST`/`PUT /categories`. El autor de un curso no puede decidir sobre él. Al
  autorizar, el outbox invalida la caché y purga el borde en segundos y publica `course.published`.
- **US4 lista** (reseñas): `POST /courses/{slug}/reviews`, `GET`/`PATCH …/reviews/me` (estudiante
  inscrito, una por curso) y `PUT /reviews/{id}/visibility` (Dirección: ocultar con motivo o mostrar).
  Crear o editar una reseña no invalida el listado (el promedio se actualiza por TTL, ≤ 5 min); ocultar
  o mostrar sí, y ajusta el promedio en la misma transacción. Ver `specs/002-catalogo-cursos/tasks.md`.

## Caché de lectura pública (ADR-015)

Cada respuesta pública pasa por una caché Redis con claves versionadas y single-flight:

- `X-Cache: MISS` la primera vez y `HIT` después (también para quien esperó a que otra petición
  llenara la caché). Si Redis cae, las lecturas siguen (de la base de datos) con `X-Cache: MISS`.
- `Cache-Control: public, max-age=30, s-maxage=60, stale-while-revalidate=120` (variables `EDGE_*`).
  Un 404 lleva `s-maxage=15`; los errores y todo lo autenticado, `no-store`.
- Invalidar es incrementar `courses:list:ver`, `course:{slug}:ver` o `catalog:categories:ver` (lo hace
  el relé del outbox). Para ver cursos sembrados por SQL al instante: `redis-cli INCR courses:list:ver`.
- Inscripciones de desarrollo (mientras no exista el módulo de compra): `REDIS_URL=... node scripts/dev-enroll.mjs <courseId> <userId>`.
- Cursos de prueba para carga: `ALLOW_LOAD_SEED=true DIRECT_URL=... node scripts/seed-load-courses.mjs 500`.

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

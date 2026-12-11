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
  `GET`/`PATCH /teacher/courses/{id}`, `PUT …/syllabus`, `POST …/submit` y `…/withdraw`. Desde la spec 017,
  ningún cambio de un curso publicado se publica sin la Dirección (ver abajo; reemplaza FR-013).
- **US3 lista** (Dirección): `GET /director/submissions` (bandeja, los más antiguos primero),
  `GET /director/courses/{id}` (curso completo con historial), `POST …/approve` y `…/reject` (motivo
  obligatorio), y `POST`/`PUT /categories`. El autor de un curso no puede decidir sobre él. Al
  autorizar, el outbox invalida la caché y purga el borde en segundos y publica `course.published`.
- **US4 lista** (reseñas): `POST /courses/{slug}/reviews`, `GET`/`PATCH …/reviews/me` (estudiante
  inscrito, una por curso) y `PUT /reviews/{id}/visibility` (Dirección: ocultar con motivo o mostrar).
  Crear o editar una reseña no invalida el listado (el promedio se actualiza por TTL, ≤ 5 min); ocultar
  o mostrar sí, y ajusta el promedio en la misma transacción.

El detalle de tareas está en `specs/002-catalogo-cursos/tasks.md`.

## Revisión de cambios, estados y transferencia (spec 017, [ADR-025](../../docs/adr/ADR-025-incorporacion-docentes-y-revision-de-cambios.md))

- **Versión en borrador** (`course_drafts`): en un curso `published` o `coming_soon`, `PATCH` y `PUT …/syllabus`
  escriben en el borrador; `POST …/submit` lo envía a revisión y la Dirección lo aprueba (se aplica en una
  transacción) o lo rechaza con motivo. Los alumnos siempre ven lo publicado.
- **Videos `staged`**: un video listo de un curso vivo va al borrador y emite `lesson.video.staged` (ai-assistant lo
  transcribe sin ingerirlo); al aprobar se emiten `lesson.video.ready` y `lesson.video.removed`. El temario interno
  acepta `include=draft` (docente dueño y Dirección) e `include=unpublished` (alumnos inscritos en cursos retirados).
  Un video que estuvo listo se borra del almacenamiento 20 min después de reemplazarlo o quitarlo (los alumnos
  pueden tener una copia del temario de 5 min y una URL firmada de 15 min); las subidas rechazadas, al instante.
- **Estados**: `coming_soon` («Próximamente»: visible en el listado y el detalle, sin compra). La Dirección autoriza
  como publicado o «Próximamente» (`approve` con `as`) y cambia el estado con
  `POST /director/courses/{id}/status` (`publish`, `coming_soon` o `retire` con motivo de 10 a 500 caracteres;
  retirar devuelve el curso a `draft` y emite `course.retired`).
- **Dirección**: `GET /director/courses` (todos los cursos con su docente, `q` busca en título y docente),
  `POST /director/courses/{id}/transfer` (cambia solo dueño y nombre visible; el resto cuelga del `courseId`) y
  `GET /director/audit` (historial de `audit_log`, que solo admite inserciones por trigger).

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

Marcadores en la sección `catalog` de [`.env.example`](../../.env.example); nada de secretos en el
repositorio.

| Variable                                        | Por defecto              | Uso                                                                                                                                                                                                                   |
| ----------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                  | —                        | PostgreSQL por PgBouncer (modo transacción)                                                                                                                                                                           |
| `DIRECT_URL`                                    | —                        | Conexión directa, solo migraciones y scripts de siembra                                                                                                                                                               |
| `DATABASE_REPLICA_URL`                          | vacío                    | Réplica de lectura para las lecturas públicas; si falta o cae, se lee del primario                                                                                                                                    |
| `REDIS_URL`                                     | `redis://localhost:6379` | Caché, versiones, candados, sesiones (`auth-guard`) y el stream `catalog:events`                                                                                                                                      |
| `AUTH_JWKS_URL`                                 | —                        | JWKS público de `auth` para validar los JWT                                                                                                                                                                           |
| `PUBLIC_BASE_URL`                               | `http://localhost:8080`  | URL pública del gateway: base de las URLs de purga (obligatoria en producción)                                                                                                                                        |
| `CACHE_TTL_SECONDS`                             | `300` (máx. 300)         | TTL de la caché del origen; se aplica jitter hacia abajo (240–300 s)                                                                                                                                                  |
| `EDGE_MAX_AGE` / `EDGE_S_MAXAGE` / `EDGE_SWR`   | `30` / `60` / `120`      | `Cache-Control` de las rutas públicas (el tope de obsolescencia en el borde es `s-maxage + swr`)                                                                                                                      |
| `CDN_PURGER`                                    | `log`                    | `log` (registra) o `noop`; el adaptador de Cloudflare queda fuera de esta versión                                                                                                                                     |
| `CDN_PURGE_MODE`                                | `url`                    | `url` (plan gratuito) o `tag` (purga por `Cache-Tag`)                                                                                                                                                                 |
| `ENROLLMENT_CHECKER` / `ALLOW_FAKE_ENROLLMENTS` | `redis` / `false`        | Inscripciones: `projected` (valor normal, con purchase en marcha), `redis` (desarrollo sin purchase) o `fake` (pruebas; en producción exige `ALLOW_FAKE_ENROLLMENTS=true`). Compose y `.env.example` usan `projected` |

## Borde (Cloudflare): URLs canónicas y purga

- Cloudflare no cachea JSON por defecto: crea una regla de caché para `/api/catalog/courses*` y
  `/api/catalog/categories` (_elegible para caché_, _respetar el `Cache-Control` del origen_).
- El borde cachea por la URL exacta: el cliente web debe construir URLs **canónicas** (parámetros
  ordenados alfabéticamente y sin los que tengan su valor por defecto), p. ej.
  `/courses?category=datos&page=2&q=sql`.
- Purga por **URL** (predeterminada): al cambiar un curso se purgan su detalle, la primera página de
  sus reseñas y el listado conocido (`/courses`, `?page=2`, `?page=3` y `?category=<slug>`). Las
  combinaciones de filtros que no se pueden enumerar caducan por `s-maxage + swr` (≤ 180 s). La purga
  por **etiqueta** (`CDN_PURGE_MODE=tag`, `Cache-Tag: catalog-list` o `course-<slug>`) las cubre todas
  si el plan lo permite.

## Comandos

```bash
pnpm --filter @eis/catalog dev                  # servicio en el puerto 3002
pnpm --filter @eis/catalog test:coverage        # unitarias; umbral de 70 % en domain y application
pnpm --filter @eis/catalog test:integration     # Testcontainers: PostgreSQL y Redis
pnpm --filter @eis/catalog test:integration:pgbouncer
pnpm --filter @eis/catalog prisma:migrate       # migraciones (DIRECT_URL, sin PgBouncer)
k6 run -e BASE_URL=http://localhost:8080/api/catalog tests/load/catalog-read.js   # ver tests/load/README.md
```

`TEST_PG_WAIT_MS` (90 000 por defecto) ajusta cuánto espera el arnés de integración a que arranque
PostgreSQL.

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

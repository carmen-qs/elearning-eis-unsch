# Research: Módulo de Catálogo de Cursos

Las decisiones de base las fijó el usuario en la petición del plan. Aquí se registran su
justificación, las alternativas y los **ajustes** que el diseño obligó a hacer (marcados con ⚠).
No quedan incógnitas pendientes.

## R-01 Caché de dos niveles con invalidación por versión

- **Decisión**:
  1. **Origen (Redis, cache-aside)**. Detalle: `course:{slug}:v{n}`, con `n` leído de
     `course:{slug}:ver`. Listado: `courses:list:v{N}:{sha1(consulta canónica)}`, con `N` leído de
     `courses:list:ver`. Reseñas: `course:{slug}:v{n}:reviews:{page}:{size}`. Invalidar es
     `INCR` de la versión: las claves viejas quedan huérfanas y caducan solas.
  2. **Borde (Cloudflare)**. Las rutas públicas `GET` devuelven
     `Cache-Control: public, max-age=30, s-maxage=60, stale-while-revalidate=120` (más
     `Cache-Tag` si `CDN_PURGE_MODE=tag`). `X-Cache: HIT|MISS` refleja la caché Redis.
- **TTL**: 300 s con jitter **hacia abajo** (240–300 s) para que ninguna entrada supere los 5 min
  de SC-004 y para que no caduquen todas a la vez.
- **Rationale**: invalidar con versión evita enumerar claves del listado (hay una por combinación de
  filtros). Cuesta dos lecturas a Redis por petición (versión y valor), sub-milisegundo cada una.
  Un `DEL` de claves conocidas solo serviría para el detalle.
- **Alternativas**: `DEL` por patrón (`SCAN`, caro y no atómico); un TTL corto sin invalidación
  (incumple "se publica y se ve", FR-028); caché en memoria de la instancia (válida solo como
  micro-caché, pero rompe la coherencia entre réplicas y no aporta sobre Redis).
- ⚠ **Ajuste 1 — `stale-while-revalidate`**: el pedido fijaba `s-maxage=60, swr=300`. El borde
  puede servir una copia hasta `s-maxage + swr` = 360 s, más que los 300 s de SC-004 si la purga
  falla. Se usa `swr=120` (tope 180 s) por defecto; los tres valores son variables de entorno
  (`EDGE_MAX_AGE`, `EDGE_S_MAXAGE`, `EDGE_SWR`). Quien acepte relajar SC-004 puede subir `swr` a 300.
- ⚠ **Ajuste 2 — qué invalida el listado**: publicar, autorizar un cambio, editar el curso y
  **ocultar o mostrar** una reseña invalidan (listado y detalle). **Crear o editar** una reseña
  **no** invalida: solo cambia promedio y conteo, FR-028 los permite hasta 5 min y, si cada reseña
  incrementara `courses:list:ver`, un curso popular con reseñas frecuentes vaciaría la caché del
  listado entero. El promedio se pone al día por TTL. Las reseñas ocultas sí invalidan porque son un
  hecho de moderación.
- **Aceptado**: si Redis o Cloudflare fallan al invalidar, la obsolescencia queda acotada por el TTL
  del origen (≤ 300 s) más el del borde (≤ 180 s). Se registra y se reintenta (R-05).

## R-02 Estampida de caché: single-flight

- **Decisión**: en un fallo de caché, la petición hace `SET lock:{clave} <id> NX PX 5000`. Quien
  obtiene el candado consulta la base de datos, escribe la clave y suelta el candado (comparación
  por valor, script Lua). Los demás sondean la clave cada 25 ms hasta 2 s y, si sigue vacía, leen la
  base de datos una sola vez por instancia (coalescencia en proceso con un mapa de promesas, que es
  efímero y no guarda estado de negocio).
- **Rationale**: con miles de visitantes abriendo el mismo curso a la vez, la primera petición
  repone la caché y el resto no toca la base de datos.
- **Falla abierta**: si Redis no responde, las lecturas públicas van a la base de datos (con
  coalescencia en proceso) en lugar de devolver 503; es lo contrario de `auth-guard` (ADR-013) porque
  aquí el dato es público y de menor riesgo. `X-Cache: MISS`.
- **Alternativas**: Redlock (innecesario con un solo Redis), refresco probabilístico anticipado
  (más lógica sin ganar nada con el candado).

## R-03 Lecturas: réplica con respaldo al primario

- **Decisión**: dos clientes Prisma (`write` y `read`) como en `auth` (`selectClients`), pero con un
  `ReadExecutor` que intenta la réplica y, ante un error de conexión o de tiempo de espera, repite
  una vez en el primario y deja el interruptor de la réplica abierto 10 s. Sin
  `DATABASE_REPLICA_URL`, ambos apuntan al primario.
- **Lecturas del primario** (por el retardo de replicación): "mis cursos", la vista de la Dirección y
  cualquier lectura que siga a una escritura propia. Solo las consultas **públicas** usan la
  réplica; ya están amortiguadas por la caché.
- **Alternativas**: leer siempre del primario (incumple VI); réplica sin respaldo (una réplica
  caída tumba el catálogo).

## R-04 Búsqueda en PostgreSQL en español

- **Decisión**: configuración de texto propia
  `catalog.es_unaccent` (`COPY = pg_catalog.spanish` con `unaccent` antepuesto al diccionario
  `spanish_stem`), columna `search_vector tsvector` mantenida por un **trigger** y un índice GIN.
  Pesos: título A, categoría y docente B, descripción C. Consulta con
  `websearch_to_tsquery('catalog.es_unaccent', $1)` (nunca falla por sintaxis y trata el texto como
  texto, sin interpolarlo) y orden por `ts_rank_cd`.
- **Rationale**: el trigger permite indexar columnas de otras tablas (el nombre de la categoría) y
  evita el problema de que `unaccent()` no es `IMMUTABLE` y no sirve en columnas generadas.
  Renombrar una categoría "toca" sus cursos para recalcular el vector.
- **Prisma**: no modela `tsvector` ni GIN; la columna es `Unsupported("tsvector")`, la migración SQL
  la crea y las consultas de búsqueda usan `$queryRaw` con `Prisma.sql` (parametrizado).
- **Extensión**: `CREATE EXTENSION IF NOT EXISTS unaccent` va **en la migración** (la imagen de
  desarrollo la trae, y es una extensión "de confianza" en PostgreSQL 16, de modo que el dueño de la
  base puede crearla). No se depende de `infra/postgres/init`, que solo corre con un volumen nuevo.
- **Alternativas**: `ILIKE` (sin ranking ni índice útil), `pg_trgm` (tolera erratas pero no
  lematiza el español), un buscador externo (OpenSearch: costo y piezas que el principio X no
  justifica).
- **Honestidad sobre el volumen**: el catálogo tendrá cientos o pocos miles de cursos; a esa escala
  la caché pesa mucho más que los índices. Se crean porque el diseño lo pide y porque son baratos.

- **Verificación con 5 000 cursos** (T094, 2026-11-27; 10 033 reseñas; `EXPLAIN (ANALYZE)` de las
  consultas de `PrismaCatalogReadModel`, sin Redis ni borde):

  | Consulta                                                | Plan                                                                                          | Tiempo                                                |
  | ------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
  | Búsqueda selectiva (`practica 4321`)                    | `Bitmap Index Scan` en `courses_pub_search_gin`                                               | 0,12 ms                                               |
  | Búsqueda amplia (`sql`, 10 % de los cursos), relevancia | `Seq Scan` + `top-N heapsort` (a esa selectividad el planificador prefiere recorrer la tabla) | 6,5 ms                                                |
  | Búsqueda amplia sin relevancia, más recientes           | `Index Scan` en `courses_pub_newest_idx`                                                      | 0,10 ms                                               |
  | Listado por defecto                                     | `Index Scan` en `courses_pub_newest_idx`                                                      | 8,5 ms (cuenta las 5 001 filas por `COUNT(*) OVER()`) |
  | Filtro por categoría                                    | `Index Scan` en `courses_pub_newest_idx`                                                      | 0,07 ms                                               |
  | Modalidad + precio + valoración, orden por valoración   | `Seq Scan` + `top-N heapsort` (600 filas)                                                     | 1,5 ms                                                |
  | Detalle por slug                                        | `Index Scan` en `courses_slug_key`                                                            | 0,02 ms                                               |
  | Reseñas visibles de un curso                            | `Bitmap Index Scan` en `reviews_visible_by_course_idx`                                        | 0,05 ms                                               |

  Conclusión: todas responden en ≤ 10 ms sin caché. El GIN se usa cuando la búsqueda es selectiva; con
  una palabra que aparece en el 10 % de los cursos el planificador elige recorrer la tabla, y con este
  volumen es más barato. El coste del `COUNT(*) OVER()` del listado crece con el número de coincidencias,
  otra razón para cachear los listados.

## R-05 Outbox transaccional para invalidación, purga y eventos

- **Problema**: invalidar Redis, purgar el borde y publicar en Redis Streams _después_ del commit
  son tres escrituras fuera de la transacción. Si el proceso muere entre medias, un curso publicado
  puede no verse (SC-004) o un evento perderse (notificación al docente).
- **Decisión**: la transacción de negocio inserta filas en `catalog.outbox`. Un relé en cada
  instancia (`setInterval` 2 s y un empujón inmediato tras el commit) toma lotes con
  `FOR UPDATE SKIP LOCKED`, ejecuta cada acción y marca `processed_at`; las que fallan reintentan con
  retroceso exponencial. Tipos: `cache.invalidate` (versiones en Redis + `CdnPurger`) y `event`
  (`XADD`). Las acciones son idempotentes.
- **Rationale**: una sola pieza da _al-menos-una-vez_ a los tres efectos; sin ella, "un curso
  publicado aparece en pocos minutos" depende de que nada falle.
- **Costo**: una tabla, un relé de ~100 líneas y una métrica de retraso. Se justifica en
  Complexity Tracking.
- **Alternativas**: publicar tras el commit sin reintentos (pierde eventos), `LISTEN/NOTIFY` (no
  funciona con PgBouncer en modo transacción), Debezium (desproporcionado).

## R-06 Puerto `CdnPurger`

- **Decisión**: `purge({ urls, tags? })`. Adaptadores: `NoopCdnPurger`, `LogCdnPurger` (desarrollo:
  registra qué se purgaría; es el predeterminado) y `CloudflareCdnPurger` (API `purge_cache`, con
  `CF_ZONE_ID` y `CF_API_TOKEN` por entorno; se construye cuando se active el borde). El modo lo fija
  `CDN_PURGE_MODE`: **`url` (predeterminado, disponible en el plan gratuito)** o `tag` (opcional).
- **Modo `url`**: el relé calcula las URLs a purgar (con `PUBLIC_BASE_URL`) y las envía en lotes de 30. Para un curso: su detalle, la primera página de sus reseñas y el listado **conocido**:
  `/courses`, `/courses?page=2`, `/courses?page=3` y `/courses?category=<slug de su categoría>`
  (URLs canónicas, ver abajo). El borde cachea por URL exacta y el listado admite infinitas
  combinaciones de filtros, por lo que **las combinaciones no enumerables no se purgan**: caducan por
  `s-maxage + swr` (≤ 180 s, Ajuste 1). Es la limitación aceptada de la purga por URL; el detalle
  del curso, que es lo que importa al publicar, sí se purga siempre.
- **Modo `tag`** (opcional): las respuestas llevan `Cache-Tag: catalog-list` o `course-<slug>` y se
  purga por etiqueta, lo que cubre todas las combinaciones del listado. Requiere un plan de
  Cloudflare que lo permita (verificar al activarlo). La cabecera `Cache-Tag` solo se emite en este
  modo.
- **Regla de borde**: Cloudflare no cachea JSON por defecto; hace falta una regla de caché para
  `/api/catalog/courses*` y `/api/catalog/categories` que respete `Cache-Control` del origen. El
  cliente web debe construir URLs canónicas (parámetros ordenados alfabéticamente, sin valores por
  defecto), porque el borde cachea por la URL exacta y la purga por URL solo acierta con esa forma.

## R-07 Autenticación y roles

- **Decisión**: `createAuthGuard` con `remoteJwks(AUTH_JWKS_URL)` y `requireVerifiedEmail` de
  `@eis/shared`. El docente dueño del curso es `auth.sub`; nunca se acepta un `teacherId` del cuerpo.
  Las rutas públicas **no** pasan por el guard (ni consultan Redis de sesiones).
- ⚠ **Ajuste 3 — `requireRole` no está en `@eis/shared`**: hoy vive en
  `services/auth/src/http/middleware/require-role.ts` y depende del tipo `Role` del dominio de
  `auth`. El plan lo **promueve** a `packages/shared/src/require-role.ts` (con `AuthRole`, que ya
  exporta `auth-guard.ts`) y `auth` pasa a importarlo de ahí. Es la primera tarea de la fase de
  cimientos; sus pruebas se mueven con él.
- **Comprobación de rol y propiedad**: el middleware corta temprano por el rol del token; el caso de
  uso vuelve a comprobar propiedad (`course.teacherId === auth.sub`) en la base de datos. A
  diferencia de `auth` (ADR-014), un rol del token con hasta 15 min de antigüedad es aceptable para
  _docente_ y _Dirección_, porque el cambio de rol es raro y `auth` ya revoca la sesión al hacerlo
  (`change-role`); no se lee el primario por eso.
- **Riesgo aceptado (FR-031)**: docente y Dirección se autorizan con el rol del token, que puede
  tener hasta 15 min de antigüedad (una cuenta degradada conserva el permiso hasta que venza el
  token). Se acepta porque releer el rol exigiría leer `auth.users` o llamar a `auth` en cada
  petición, lo que rompería el aislamiento de datos entre servicios (principio VI) y añadiría una
  dependencia síncrona. Lo mitiga que `auth` revoca la sesión al cambiar el rol (`change-role`) y que
  el guard comprueba la sesión viva en Redis (ADR-013); la propiedad del curso sí se comprueba en la
  base de datos del catálogo en cada operación.
- **Rutas que exigen correo verificado**: toda escritura (docente, Dirección y reseñas).

## R-08 Nombres de docentes y autores de reseñas

- **Problema**: el JWT llevaba solo `sub`, `sid`, `role` y `ev`; el esquema `auth` es de otro
  servicio (principio VI). El catálogo debe mostrar el nombre del docente y de quien reseña.
- **Decisión (aprobada)**: **`auth` añade el claim `name`** al JWT de acceso (el nombre de la cuenta,
  ≤ 120 caracteres). Es una tarea de este módulo con su prueba en `auth` (emisión en login y refresh,
  y contrato en `token-claims.md`). `auth-guard` lo expone como `AuthContext.name` (opcional). El
  catálogo copia el nombre al escribir: `teacher_name` en el curso al crearlo y en cada edición del
  docente; `author_name` en la reseña al crearla o editarla. No hay llamadas entre servicios.
- **Consecuencia**: un cambio de nombre tarda hasta 15 min en llegar (vigencia del JWT) y no se
  refleja en lo ya escrito hasta la siguiente edición. Se acepta.
- **Transición**: los tokens emitidos antes del despliegue (≤ 15 min) no llevan `name`. Una escritura
  del catálogo con un token sin `name` responde 401 `TOKEN_OUTDATED` ("Renueva tu sesión") y el
  cliente hace `POST /refresh`; las lecturas no se ven afectadas.
- **Alternativas**: llamar a `GET /me` (dependencia síncrona entre servicios, descartada por el
  usuario); leer `auth.users` (viola VI); un evento `user.updated` (no existe todavía).

## R-09 Inscripción: `EnrollmentChecker`

- **Decisión**: puerto `EnrollmentChecker` con `isEnrolled(userId, courseId)` y
  `hasEnrollments(courseId)` (esta última para impedir borrar clases con inscritos). Adaptador
  `FakeEnrollmentChecker` (arnés de pruebas: conjunto en memoria) y `RedisEnrollmentChecker` para
  desarrollo (conjuntos `catalog:dev:enrolled:{courseId}`, que un script de desarrollo rellena). Al
  arrancar en producción con el adaptador falso sin `ALLOW_FAKE_ENROLLMENTS=true`, el servicio no
  arranca.
- **Futuro** (documentado en `contracts/redis-and-events.md`): el módulo de compra publicará
  `enrollment.created` en un stream de Redis; un consumidor del catálogo lo proyectará en una tabla
  `catalog.enrollments(user_id, course_id)` y un `ProjectedEnrollmentChecker` sustituirá al falso
  sin tocar el dominio.
- **Alternativas**: llamar a la API de compra en cada reseña (acopla y no escala), tabla compartida
  (viola VI).

## R-10 Eventos en Redis Streams

- **Decisión**: un solo stream `catalog:events` con campo `type`: `course.published` (primera
  autorización del curso) y `course.reviewed` (reseña creada, editada, ocultada o mostrada; su
  `teacherId` servirá para notificar al docente). `XADD MAXLEN ~ 10000`, publicado por el relé del
  outbox. Esquema en `contracts/redis-and-events.md`.
- **Alternativas**: un stream por tipo (más claves para el mismo consumidor), pub/sub (pierde
  mensajes sin consumidor).

## R-11 Cambios sensibles pendientes (FR-013, opción B)

- **Decisión**: un solo concepto, `Submission`, con `kind = initial | change`. Un cambio sensible a un
  curso publicado crea una `Submission(kind=change, proposed={...})`; el curso conserva sus valores
  vigentes. Aprobar aplica `proposed` sobre el curso en la misma transacción (con `FOR UPDATE`),
  rechazar o retirar la cierra sin tocar el curso. Un índice único parcial garantiza **una sola**
  `pending` por curso. El historial de revisiones (FR-021) es la propia tabla.
- **Campos sensibles**: `modality`, `price_cents`, `access_start`, `access_end`, `min_progress_pct`.
  Todo lo demás se aplica de inmediato, con `version` incrementada.
- **Si un `PATCH` mezcla campos**: se aplican los inmediatos y se registra un solo cambio pendiente
  con los sensibles. Si ya había uno pendiente, 409 `CHANGE_ALREADY_PENDING` (el docente lo retira
  primero).
- **Auditoría (FR-030)**: tabla `audit_log` con valor anterior y nuevo; se escribe en la misma
  transacción.

## R-12 Edición concurrente y orden del temario

- **Decisión**: `courses.version` (bloqueo optimista). Todo `PATCH` y el `PUT` del temario envían la
  versión leída; `UPDATE ... WHERE id = $1 AND version = $2` y 0 filas → 409 `EDIT_CONFLICT`.
- **Temario**: `PUT /teacher/courses/{id}/syllabus` reemplaza el árbol completo (secciones y clases
  con `position`), en una transacción, y recalcula `duration_seconds` y `lesson_count`. Conserva los
  `id` informados para no romper referencias futuras de progreso. Es más simple que 8 endpoints de
  CRUD anidado y permite reordenar de forma atómica.

## R-13 Valoración desnormalizada

- **Decisión**: `rating_sum` y `rating_count` en `courses`, ajustados con `UPDATE ... SET
rating_sum = rating_sum + $delta` **en la misma transacción** que crea, edita u oculta la reseña
  (incremento atómico, sin leer y escribir, así no hay actualizaciones perdidas con reseñas
  simultáneas). `rating_avg` es una columna **generada** (`rating_sum::numeric / NULLIF(rating_count, 0)`)
  con índice para el filtro y el orden.
- **Reseña ocultada**: resta su valoración y su conteo; mostrarla de nuevo los suma.
- **Prueba de coherencia**: una prueba de integración compara `rating_sum/count` con el agregado de
  `reviews` tras reseñas concurrentes y ocultamientos.

## R-14 PgBouncer en modo transacción

- **Decisión**: igual que `auth` (R-10 de la spec 001): `@prisma/adapter-pg` por PgBouncer, sin
  `pg_advisory_lock` de sesión ni `LISTEN/NOTIFY`, migraciones por `DIRECT_URL`. El relé del outbox
  usa `FOR UPDATE SKIP LOCKED` **dentro** de una transacción, compatible con este modo. La
  integración se ejecuta también con `TEST_PGBOUNCER=1`.

## R-15 Slugs

- **Decisión**: `slug = slugify(título) + '-' + 6 caracteres aleatorios`, generado al crear el curso
  y **inmutable** (las claves de caché, las URLs y las etiquetas del borde dependen de él). Dos
  cursos con el mismo título quedan distintos (caso límite de la spec).

## R-16 Cursos gratuitos con ventana vencida

- **Decisión**: el listado añade `modality = 'paid' OR access_end > now()`. El detalle sigue
  accesible y calcula `accessWindow.state` (`upcoming`, `open`, `closed`) al construir la respuesta;
  como la respuesta se cachea hasta 5 min, el estado puede tardar ese tiempo en cambiar al cruzar la
  frontera. Aceptado.

## R-17 Fuera de alcance detectado

- **Reasignar docente** de un curso cuyo autor ya no tiene el rol: aparece en los casos límite, pero
  ningún requisito funcional lo define; no se construye en esta versión.
- **Notificar al docente** de una decisión: solo se emite `course.reviewed` y el estado queda
  consultable; el envío lo hará `notification-worker` más adelante.
- **Límite de peticiones por IP** en nginx: no se configura aquí; el borde y la caché absorben el
  pico. Si hiciera falta, es un cambio de `infra/` con su propia decisión.

# Claves de Redis y eventos del catálogo

## Claves

| Clave                                                | Tipo          | TTL                 | Uso                                                             |
| ---------------------------------------------------- | ------------- | ------------------- | --------------------------------------------------------------- |
| `courses:list:ver`                                   | entero        | sin TTL             | versión global del listado; `INCR` invalida todas las páginas   |
| `courses:list:v{N}:{sha1}`                           | cadena JSON   | 240–300 s (jitter)  | una página de resultados; `sha1` de la consulta canónica        |
| `course:{slug}:ver`                                  | entero        | sin TTL             | versión del detalle de un curso                                 |
| `course:{slug}:v{n}`                                 | cadena JSON   | 240–300 s           | detalle (incluye temario y valoración)                          |
| `course:{slug}:v{n}:reviews:{page}:{size}`           | cadena JSON   | 240–300 s           | página de reseñas visibles                                      |
| `catalog:categories:ver` / `catalog:categories:v{n}` | entero / JSON | sin TTL / 240–300 s | categorías                                                      |
| `lock:{clave}`                                       | cadena        | 5 s                 | single-flight (`SET NX PX 5000`, se suelta comparando el valor) |
| `catalog:dev:enrolled:{courseId}`                    | SET           | sin TTL             | solo desarrollo: adaptador falso de inscripciones               |

- **Consulta canónica**: parámetros ordenados alfabéticamente, valores por defecto omitidos, `q`
  recortado y en minúsculas. Dos URLs equivalentes comparten clave.
- **Respuestas negativas**: un 404 de detalle se cachea 15 s (`course:{slug}:v{n}` con marca
  `{"missing":true}`) para absorber barridos de URLs inexistentes; publicar el curso incrementa
  `course:{slug}:ver` y lo hace visible al instante en el origen.
- **Lectura**: dos `GET` (versión y luego valor). Si Redis no responde, se lee la base de datos y la
  respuesta lleva `X-Cache: MISS`.
- **Orden de escritura** (single-flight): `SET lock NX PX` → consultar → `SET clave EX ttl` →
  liberar el candado con un script Lua que compara el valor.

## Outbox → efectos

El relé procesa `catalog.outbox` (ver `data-model.md`). Cada fila `kind = 'cache'` ejecuta, en este
orden y de forma idempotente:

1. `INCR courses:list:ver` (si `payload.list`), `INCR course:{slug}:ver` por cada slug de
   `payload.slugs`, y `INCR catalog:categories:ver` (si `payload.categories`).
2. `CdnPurger.purge(...)` según `CDN_PURGE_MODE`: en modo `url` (predeterminado) las URLs del detalle,
   de la primera página de reseñas y del listado conocido (`/courses`, `?page=2`, `?page=3`,
   `?category=<slug>`) en lotes de 30; en modo `tag`, las etiquetas `catalog-list` y `course-{slug}`.

Las filas `cache` llevan `{ list, slugs, categories, categorySlug }`; `categorySlug` es el slug de la
categoría del curso y permite construir la URL `?category=<slug>` de la purga por URL.

Quién escribe cada tipo de fila:

| Acción de negocio                                                         | `list`            | slugs    | evento             |
| ------------------------------------------------------------------------- | ----------------- | -------- | ------------------ |
| Autorizar el primer envío (publicar)                                      | sí                | el curso | `course.published` |
| Autorizar un cambio sensible                                              | sí                | el curso | —                  |
| Editar título, descripción, categoría o temario de un curso **publicado** | sí                | el curso | —                  |
| Ocultar o mostrar una reseña                                              | sí                | el curso | `course.reviewed`  |
| Crear o editar una reseña                                                 | **no**            | **no**   | `course.reviewed`  |
| Crear o renombrar categoría                                               | sí (+ categorías) | —        | —                  |

Crear o editar una reseña no invalida (Ajuste 2 de `research.md`): el promedio y las reseñas nuevas
se ven al caducar la caché (≤ 5 min), cumpliendo FR-028.

## Stream `catalog:events`

`XADD catalog:events MAXLEN ~ 10000 * ...` publicado por el relé. Campos comunes:

| Campo        | Valor                                  |
| ------------ | -------------------------------------- |
| `type`       | `course.published`, `course.reviewed`, `course.rejected` o `course.change_approved` |
| `occurredAt` | ISO 8601                               |
| `requestId`  | id de la petición origen               |
| `payload`    | JSON (ver abajo)                       |

**`course.published`**: `{ courseId, slug, title, teacherId, categoryId, modality, publishedAt }`.

**`course.rejected`**: `{ courseId, slug, title, teacherId, kind: initial | change, reason }` (rechazo de la Dirección; lo consume `notification-worker`).

**`course.change_approved`**: `{ courseId, slug, title, teacherId }` (autorización de un cambio sensible de un curso ya publicado).

**`course.reviewed`**: `{ courseId, slug, teacherId, reviewId, rating, action }` con `action` ∈
`created | edited | hidden | shown`. No incluye el comentario ni el nombre del estudiante. Servirá
para notificar al docente.

El consumidor lee con un grupo de consumidores y confirma con `XACK`. Entrega _al-menos-una-vez_:
los consumidores deben ser idempotentes (`reviewId` + `action` + `occurredAt`).

## Eventos que el catálogo consume: `purchase:events`

El módulo de compra publica `enrollment.created` y `enrollment.expired` en el stream
`purchase:events` (ver `specs/003-compra-inscripcion/contracts/redis-and-events.md`). El catálogo los
lee con el grupo de consumidores `catalog` (`XREADGROUP`, `XACK` tras aplicar, `XAUTOCLAIM` para los
pendientes de una instancia caída) y los proyecta en `catalog.enrollments(user_id, course_id,
expires_at)`. `ProjectedEnrollmentChecker` (`ENROLLMENT_CHECKER=projected`, valor del compose y de
`.env.example`) reemplaza a los verificadores de desarrollo: una inscripción cuenta si no vence o si
`expires_at` aún no llegó, de modo que el cierre del acceso gratuito es inmediato aunque el evento
tarde. Un mensaje malformado se descarta y se confirma para no bloquear el grupo.

# Data Model: Módulo de Catálogo de Cursos

Esquema PostgreSQL **`catalog`** (principio VI), acceso por PgBouncer. Prisma modela las tablas;
`search_vector`, `rating_avg`, los triggers, los índices parciales y la configuración de texto se
crean en SQL dentro de la migración. Dinero en **céntimos de PEN** (enteros).

**Glosario spec ↔ esquema**: _Revisión_ = tabla `submissions`; _envío_ = una fila de `submissions`;
_Cambio pendiente de autorización_ = `submissions` con `kind = 'change'` y `status = 'pending'`;
_Reseña_ = tabla `reviews`; _Valoración del curso_ = `courses.rating_sum`, `rating_count` y
`rating_avg`.

**Decisión sobre un cambio (para el docente)**: no hay columna nueva. La API la deriva de la última
`submissions` con `kind = 'change'` cerrada (`approved` o `rejected`) y la expone como
`lastChangeDecision` (estado, motivo y fecha), de modo que el docente ve el motivo de un cambio
rechazado aunque el curso siga publicado.

## Enumeraciones

| Enum               | Valores                                        |
| ------------------ | ---------------------------------------------- |
| `CourseStatus`     | `draft`, `in_review`, `published`, `rejected`  |
| `Modality`         | `paid`, `free_limited`                         |
| `SubmissionKind`   | `initial`, `change`                            |
| `SubmissionStatus` | `pending`, `approved`, `rejected`, `withdrawn` |

## Tablas

### `categories`

| Columna       | Tipo              | Notas               |
| ------------- | ----------------- | ------------------- |
| `id`          | uuid PK           |                     |
| `slug`        | varchar(80) único | derivado del nombre |
| `name`        | varchar(80) único |                     |
| `description` | varchar(300)      |                     |
| `created_at`  | timestamptz       |                     |

Administradas solo por la Dirección. Lista inicial acordada por la Escuela, sembrada por migración o
script.

### `courses`

| Columna                    | Tipo                      | Notas                                                                     |
| -------------------------- | ------------------------- | ------------------------------------------------------------------------- |
| `id`                       | uuid PK                   |                                                                           |
| `slug`                     | varchar(120) único        | inmutable (R-15)                                                          |
| `title`                    | varchar(160)              |                                                                           |
| `description`              | text                      | máx. 5 000                                                                |
| `category_id`              | uuid FK → `categories`    |                                                                           |
| `teacher_id`               | uuid                      | `sub` del JWT; **sin FK** (el esquema `auth` es de otro servicio)         |
| `teacher_name`             | varchar(120)              | copia (R-08)                                                              |
| `status`                   | `CourseStatus`            | por defecto `draft`                                                       |
| `modality`                 | `Modality`                | por defecto `paid`                                                        |
| `price_cents`              | integer null              | `> 0` si `paid`; `null` si `free_limited`                                 |
| `access_start`             | timestamptz null          | solo `free_limited`                                                       |
| `access_end`               | timestamptz null          | `> access_start`                                                          |
| `min_progress_pct`         | smallint null             | 1–100, solo `free_limited`                                                |
| `duration_seconds`         | integer                   | suma de clases; recalculada con el temario                                |
| `lesson_count`             | integer                   |                                                                           |
| `rating_sum`               | integer                   | solo reseñas visibles (R-13)                                              |
| `rating_count`             | integer                   |                                                                           |
| `rating_avg`               | numeric(4,3) **generada** | `rating_sum::numeric / NULLIF(rating_count, 0)`; se muestra con 1 decimal |
| `search_vector`            | tsvector                  | trigger (R-04)                                                            |
| `version`                  | integer                   | bloqueo optimista (R-12)                                                  |
| `rejection_reason`         | varchar(1000) null        | copia del motivo del último rechazo inicial, para mostrarlo al docente    |
| `published_at`             | timestamptz null          | primera publicación                                                       |
| `created_at`, `updated_at` | timestamptz               |                                                                           |

**Restricciones `CHECK`**: coherencia modalidad/precio/ventana
(`modality='paid' → price_cents > 0 AND access_* IS NULL AND min_progress_pct IS NULL`;
`modality='free_limited' → price_cents IS NULL AND access_start < access_end AND min_progress_pct BETWEEN 1 AND 100`)
**solo se exigen cuando `status <> 'draft'`**, porque un borrador puede estar incompleto (FR-014 lo
valida al enviar).

**Índices** (los parciales cubren solo `status = 'published'`):

| Índice                                                        | Sirve para                               |
| ------------------------------------------------------------- | ---------------------------------------- |
| GIN `(search_vector)` parcial                                 | búsqueda de texto                        |
| `(category_id, published_at DESC, id)` parcial                | filtro por categoría + orden por novedad |
| `(modality, price_cents, id)` parcial                         | filtros de modalidad y rango de precio   |
| `(rating_avg DESC NULLS LAST, rating_count DESC, id)` parcial | orden y filtro por valoración            |
| `(published_at DESC, id)` parcial                             | listado por defecto                      |
| `(teacher_id, updated_at DESC, id)`                           | "mis cursos"                             |
| `(status, updated_at)`                                        | consultas de gestión                     |

### `sections`

`id` uuid PK · `course_id` FK (cascade) · `title` varchar(160) · `position` integer ·
único `(course_id, position)` **deferrable** (permite reordenar en una transacción).

### `lessons`

`id` uuid PK · `section_id` FK (cascade) · `course_id` FK (desnormalizado para sumar duración sin
unir) · `title` varchar(160) · `duration_seconds` integer `> 0` · `position` integer ·
único `(section_id, position)` deferrable. El contenido de la clase (video, material) pertenece a
otro módulo.

### `submissions` (Revisión)

| Columna        | Tipo               | Notas                                                                           |
| -------------- | ------------------ | ------------------------------------------------------------------------------- |
| `id`           | uuid PK            |                                                                                 |
| `course_id`    | uuid FK            |                                                                                 |
| `kind`         | `SubmissionKind`   | `initial` o `change`                                                            |
| `status`       | `SubmissionStatus` |                                                                                 |
| `proposed`     | jsonb null         | solo `change`: `{modality, priceCents, accessStart, accessEnd, minProgressPct}` |
| `submitted_by` | uuid               | docente                                                                         |
| `submitted_at` | timestamptz        |                                                                                 |
| `decided_by`   | uuid null          | Dirección (o docente si `withdrawn`)                                            |
| `decided_at`   | timestamptz null   |                                                                                 |
| `reason`       | varchar(1000) null | obligatorio en `rejected`                                                       |

**Índice único parcial**: `(course_id) WHERE status = 'pending'` — una sola revisión pendiente por
curso. Índice de la bandeja: `(status, submitted_at, id)`.

### `reviews` (Reseña)

| Columna         | Tipo              | Notas                   |
| --------------- | ----------------- | ----------------------- |
| `id`            | uuid PK           |                         |
| `course_id`     | uuid FK           |                         |
| `student_id`    | uuid              | `sub` del JWT; sin FK   |
| `author_name`   | varchar(120)      | copia (R-08)            |
| `rating`        | smallint          | `CHECK BETWEEN 1 AND 5` |
| `comment`       | varchar(2000)     | no vacío                |
| `created_at`    | timestamptz       |                         |
| `edited_at`     | timestamptz null  |                         |
| `hidden_at`     | timestamptz null  | oculta si no es nulo    |
| `hidden_by`     | uuid null         | Dirección               |
| `hidden_reason` | varchar(500) null | obligatorio al ocultar  |

**Único** `(course_id, student_id)` (una reseña por curso). Índice de listado:
`(course_id, created_at DESC, id) WHERE hidden_at IS NULL`.

### `audit_log` (FR-030)

`id` bigserial PK · `course_id` uuid null · `actor_id` uuid · `action` varchar(40)
(`course.submitted`, `course.approved`, `course.rejected`, `course.change_requested`,
`course.change_approved`, `course.change_rejected`, `course.updated`, `review.hidden`,
`review.shown`, `category.created`, `category.updated`) · `before` jsonb null · `after` jsonb null ·
`request_id` varchar(64) · `created_at` timestamptz. Solo inserciones.

### `outbox` (R-05)

`id` bigserial PK · `kind` varchar(20) (`cache`, `event`) · `payload` jsonb · `created_at` ·
`available_at` timestamptz · `attempts` integer · `processed_at` timestamptz null · `last_error` text
null. Índice parcial `(available_at) WHERE processed_at IS NULL`. Las filas procesadas se purgan con
una tarea periódica (retención de 7 días).

## Relaciones

```text
categories 1──* courses 1──* sections 1──* lessons
                    │ 1──* submissions
                    │ 1──* reviews
                    └ 0..* audit_log
(teacher_id, student_id → cuentas del módulo auth: solo por id, sin FK)
```

## Máquina de estados del curso

```text
              enviar (completo)            autorizar
   draft ───────────────────────► in_review ─────────► published
     ▲  ▲                           │   │                  │ ▲
     │  └──────── retirar ──────────┘   │ rechazar         │ │ autorizar cambio
     │                                  ▼                  ▼ │ (aplica `proposed`)
     └──── (editar y volver a enviar) rejected      cambio sensible ──► submission(change, pending)
                    enviar ▲────────────┘                    │
                                                  rechazar / retirar: valores vigentes intactos
```

| Desde       | Acción                      | Hacia       | Quién     | Notas                                                |
| ----------- | --------------------------- | ----------- | --------- | ---------------------------------------------------- |
| `draft`     | enviar                      | `in_review` | docente   | valida FR-014; crea `submission(initial)`            |
| `rejected`  | enviar                      | `in_review` | docente   | tras corregir                                        |
| `in_review` | retirar                     | `draft`     | docente   | cierra la submission como `withdrawn`                |
| `in_review` | autorizar                   | `published` | Dirección | fija `published_at`, evento `course.published`       |
| `in_review` | rechazar (con motivo)       | `rejected`  | Dirección | guarda `rejection_reason`                            |
| `published` | editar campos inmediatos    | `published` | docente   | `version + 1`, invalida caché                        |
| `published` | editar campos sensibles     | `published` | docente   | crea `submission(change)`; valores vigentes intactos |
| `published` | autorizar / rechazar cambio | `published` | Dirección | aplica o descarta `proposed`                         |

`in_review` no admite ediciones (FR-015). Nunca se vuelve de `published` a otro estado (despublicar
queda fuera de alcance).

## Reglas de validación (en `domain`)

| Regla                                                                                                                          | Origen         |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| Curso de pago: `priceCents > 0`                                                                                                | FR-011         |
| Gratuito: `accessStart < accessEnd`, 1 ≤ `minProgressPct` ≤ 100                                                                | FR-011         |
| Completo para enviar: descripción, categoría, ≥ 1 sección con ≥ 1 clase, precio o ventana válidos; el error lista lo que falta | FR-014         |
| Rechazar y ocultar exigen motivo no vacío                                                                                      | FR-019, FR-032 |
| Valoración entera 1–5; comentario 1–2 000 caracteres                                                                           | FR-022, FR-025 |
| Una reseña por estudiante y curso                                                                                              | FR-023         |
| No borrar clases de un curso publicado con inscritos                                                                           | caso límite    |
| Ventana de acceso vencida oculta el curso del listado                                                                          | caso límite    |

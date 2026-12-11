# Data Model: Video propio en S3 + CloudFront (spec 015)

Cada servicio solo toca su esquema (constitución VI). Las restricciones de esta página son la fuente canónica.

## 1. catalog

### 1.1 `catalog.lessons` (cambio)

| Campo                                  | Tipo               | Regla                                                                                                                                 |
| -------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `stream_video_uid` (Prisma `videoUid`) | `varchar(64)` NULL | Video **vigente** de la clase. Con S3 es `LessonVideo.id` (32 hex). `NULL` = «sin video». Patrón `^[A-Za-z0-9]{8,64}$` (sin cambios). |
| `duration_seconds`                     | `int`              | Al quedar un video `listo` se reemplaza por `LessonVideo.durationSeconds` redondeado.                                                 |

### 1.2 `catalog.lesson_videos` (nueva)

| Campo                       | Tipo                     | Regla                                                                                                               |
| --------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `id`                        | `char(32)` PK            | UUID v4 sin guiones; clave del objeto `videos/{id}/video`.                                                          |
| `lesson_id`                 | `uuid` NOT NULL          | FK `lessons(id)` ON DELETE CASCADE.                                                                                 |
| `course_id`                 | `uuid` NOT NULL          | Desnormalizado (permisos y eventos).                                                                                |
| `status`                    | enum `LessonVideoStatus` | `uploading` → `processing` → `ready` \| `rejected`; `uploading` → `cancelled` \| `expired`. Sin otras transiciones. |
| `content_type`              | `varchar(32)`            | Solo `video/mp4` o `video/webm`.                                                                                    |
| `size_bytes`                | `bigint`                 | `1 ≤ size_bytes ≤ 2 147 483 648` (2 GB).                                                                            |
| `declared_duration_seconds` | `int`                    | Del navegador; `1 ≤ x ≤ 3 600`.                                                                                     |
| `duration_seconds`          | `numeric(8,2)` NULL      | Medida en el servidor; obligatoria en `ready`; `≤ 3 602`.                                                           |
| `multipart_upload_id`       | `varchar(256)` NULL      | Solo si `size_bytes > 104 857 600` (100 MB).                                                                        |
| `part_size_bytes`           | `int` NULL               | `max(10 485 760, ceil(size_bytes / 1 000))`; NULL en subida simple.                                                 |
| `rejection_reason`          | `varchar(200)` NULL      | Obligatorio en `rejected`; texto en español para la docente, sin datos internos.                                    |
| `lease_until`               | `timestamptz` NULL       | _Lease_ del trabajo de validación.                                                                                  |
| `upload_expires_at`         | `timestamptz`            | `created_at + 24 h`; pasado eso una subida `uploading` pasa a `expired` y se borra su objeto.                       |
| `created_by`                | `uuid`                   | Docente o Dirección que pidió la subida.                                                                            |
| `created_at`, `ready_at`    | `timestamptz`            | `ready_at` solo en `ready`.                                                                                         |

Índices: `(lesson_id, status)`, `(status, lease_until)`, `(status, upload_expires_at)`.

Al borrar una clase (reemplazo del temario) o un curso, un trigger de `lessons` emite `lesson.video.removed` al
outbox (si tenía video) y el `CASCADE` borra sus filas de `lesson_videos`; un trigger de esa tabla deja cada id en
`catalog.video_deletions`, así ningún archivo queda cobrando almacenamiento aunque la transacción no hable con S3.

`catalog.video_deletions` (`video_id char(32)` PK, `requested_at`, `attempts`): objetos `videos/{id}/…` por borrar
(incluye abortar multipart pendientes). La vacía el trabajo de limpieza. También se encolan los videos `rejected`,
`cancelled`, `expired` y el vigente reemplazado (se borra su fila `ready`).

**Reglas**:

- Una subida nueva a una clase pasa a `cancelled` cualquier otra `uploading` de esa clase (gana la última, edge case).
- Al pasar a `ready`, en la misma transacción: `lessons.stream_video_uid = id`, `lessons.duration_seconds`
  actualizada, outbox `lesson.video.ready` con `replacedVideoId` = vigente anterior; los objetos del anterior se
  borran después (trabajo de limpieza).
- En `rejected` se borra el objeto; el vigente no cambia.

### 1.3 Migración de datos demo

`UPDATE catalog.lessons SET stream_video_uid = NULL WHERE stream_video_uid ~ '^demo[A-Za-z0-9]*x$'` e inserción en el
outbox de `lesson.video.removed` por cada clase afectada (misma migración, idempotente).

## 2. progress

Sin tablas nuevas. Nuevo uso: `lesson_progress.completed = true` por marcado manual solo si el temario (`outline`)
dice `videoUid = null` para esa clase.

## 3. ai-assistant

### 3.1 `ai.lesson_captions` (nueva)

| Campo              | Tipo                  | Regla                                                                                                                 |
| ------------------ | --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `lesson_id`        | `uuid` PK             | Una fila por clase (video vigente).                                                                                   |
| `course_id`        | `uuid` NOT NULL       |                                                                                                                       |
| `video_id`         | `char(32)` NOT NULL   | Video al que corresponden los subtítulos; un `lesson.video.ready` con otro id reinicia la fila.                       |
| `status`           | enum `CaptionsStatus` | `pending` → `running` → `ready` \| `pending` (reintento) \| `failed`; `failed` → `pending` solo por reintento manual. |
| `attempts`         | `int`                 | `0 ≤ attempts ≤ 6`; un aplazamiento por cuota **no** suma.                                                            |
| `next_attempt_at`  | `timestamptz`         | Espera tras cada fallo: 1 min, 5 min, 15 min, 1 h, 4 h; al 6.º fallo, `failed`.                                                               |
| `lease_until`      | `timestamptz` NULL    | _Lease_ mientras `running` (30 min, renovable).                                                                       |
| `duration_seconds` | `numeric(8,2)`        | Del evento; para reservar cuota.                                                                                      |
| `last_error`       | `varchar(200)` NULL   | Código y mensaje corto; nunca llaves ni URLs firmadas.                                                                |
| `updated_at`       | `timestamptz`         |                                                                                                                       |

### 3.2 Redis (estado efímero compartido, no fuente de verdad)

| Clave                          | Uso                                                  | TTL             |
| ------------------------------ | ---------------------------------------------------- | --------------- |
| `ai:transcripcion:candado`     | Una transcripción a la vez en el sistema             | 120 s, renovado |
| `ai:groq:audio:h:{AAAAMMDDHH}` | Segundos de audio reservados en la hora (máx. 7 200) | 2 h             |
| `ai:groq:audio:d:{AAAAMMDD}`   | Segundos del día UTC (máx. 28 800)                   | 26 h            |
| `ai:groq:req:d:{AAAAMMDD}`     | Solicitudes del día (máx. 2 000)                     | 26 h            |

Cada solicitud reserva `max(10, duración de la parte)` segundos.

## 4. Almacenamiento de objetos

| Clave                              | Contenido                                          | Quién escribe              | Quién lee                                                 |
| ---------------------------------- | -------------------------------------------------- | -------------------------- | --------------------------------------------------------- |
| `videos/{videoId}/video`           | Archivo original (`Content-Type` firmado al subir) | Navegador (URL prefirmada) | CloudFront (OAC), catalog (rangos), ai-assistant (ffmpeg) |
| `videos/{videoId}/captions.es.vtt` | WebVTT                                             | ai-assistant               | CloudFront (OAC)                                          |

Bucket privado. Nube: `elearning-demo-videos-{cuenta}`. Local: `eis-videos` en MinIO.

## 5. Configuración nueva (variables de entorno)

| Variable                                                                                 | Servicio                               | Valores                                                             |
| ---------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------- |
| `VIDEO_STORAGE`                                                                          | catalog                                | `s3` \| `fake`                                                      |
| `VIDEO_SIGNER`                                                                           | progress                               | `cloudfront` \| `s3` \| `cloudflare` \| `fake` (prod: `cloudfront`) |
| `CAPTIONS_PROVIDER`                                                                      | ai-assistant                           | `storage` \| `cloudflare` \| `fake` (prod: `storage`)               |
| `TRANSCRIBER`                                                                            | ai-assistant                           | `groq` \| `fake` (prod: `groq`)                                     |
| `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_FORCE_PATH_STYLE`     | catalog, progress (`s3`), ai-assistant | En la nube sin endpoint (SDK por defecto)                           |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`                                               | idem                                   | **Solo local** (MinIO); en la nube, rol de la tarea                 |
| `CLOUDFRONT_DOMAIN`, `CLOUDFRONT_KEY_PAIR_ID`                                            | progress                               | De Terraform (no secretos)                                          |
| `CLOUDFRONT_PRIVATE_KEY`                                                                 | progress                               | Secreto (SSM, origen `llave-video`)                                 |
| `GROQ_API_KEY`                                                                           | ai-assistant                           | Secreto; por defecto reutiliza `LLM_API_KEY` si es Groq             |
| `VIDEO_MAX_BYTES` (2147483648), `VIDEO_MAX_SECONDS` (3600), `PLAYBACK_TTL_SECONDS` (900) | catalog / progress                     |                                                                     |

# Contrato: subida de video (catalog)

Se reflejará en `services/catalog/openapi.yaml` antes de implementar (constitución V). Todas las rutas: JWT,
rol `teacher` (dueña del curso) o `director`, correo verificado, `Cache-Control: no-store`. Errores con `AppError`.
Prefijo público: `/api/catalog`.

## POST `/teacher/courses/{courseId}/lessons/{lessonId}/video/uploads`

Crea una subida. Cancela cualquier otra `uploading` de la clase.

```json
{
  "fileName": "clase-1.mp4",
  "contentType": "video/mp4",
  "sizeBytes": 524288000,
  "durationSeconds": 1820
}
```

| Validación                                 | Error                                                          |
| ------------------------------------------ | -------------------------------------------------------------- |
| `contentType` ∉ {`video/mp4`,`video/webm`} | 422 `VIDEO_TYPE` «Solo se aceptan videos MP4 o WebM»           |
| `sizeBytes` > 2 GB                         | 422 `VIDEO_TOO_LARGE` «El video supera el máximo de 2 GB»      |
| `durationSeconds` > 3 600                  | 422 `VIDEO_TOO_LONG` «El video supera el máximo de 60 minutos» |
| No es dueña ni Dirección                   | 403 `FORBIDDEN` «No tienes permiso»                            |
| Clase inexistente                          | 404 `NOT_FOUND`                                                |

**201** (simple, ≤ 100 MB):

```json
{
  "uploadId": "9f1c…",
  "mode": "single",
  "url": "https://…",
  "headers": { "Content-Type": "video/mp4" },
  "expiresAt": "2026-12-09T21:00:00Z"
}
```

**201** (multipart):

```json
{
  "uploadId": "9f1c…",
  "mode": "multipart",
  "partSize": 10485760,
  "partCount": 50,
  "expiresAt": "…"
}
```

## POST `…/video/uploads/{uploadId}/parts`

`{ "partNumbers": [1,2,3] }` (1–20 números, cada uno `1 ≤ n ≤ partCount`) → **200**
`{ "parts": [{ "partNumber": 1, "url": "https://…" }], "expiresAt": "…" }`. 409 `UPLOAD_CLOSED` si no está `uploading`.

## GET `…/video/uploads/{uploadId}`

**200** `{ "status": "uploading", "mode": "multipart", "partSize": …, "partCount": …, "completedParts": [{"partNumber":1,"etag":"\"…\""}] }`
(para reanudar; `completedParts` sale de `ListParts`).

## POST `…/video/uploads/{uploadId}/complete`

`{ "parts": [{ "partNumber": 1, "etag": "\"…\"" }] }` (vacío en `single`). El servidor completa el multipart, verifica
con `HEAD` que el tamaño coincide y pasa a `processing`. **202** `{ "status": "processing" }`.
409 `UPLOAD_CLOSED`; 422 `UPLOAD_INCOMPLETE` si faltan partes o el tamaño no coincide.

## DELETE `…/video/uploads/{uploadId}`

Aborta (multipart) o borra el objeto; pasa a `cancelled`. **204**.

## GET `/teacher/courses/{courseId}/videos`

Estado del video por clase para el panel:

```json
{ "lessons": [ { "lessonId": "…", "video": { "status": "ready", "durationSeconds": 1820.4, "readyAt": "…" },
  "pending": { "uploadId": "…", "status": "processing" } | null,
  "lastRejection": { "reason": "Formato de video no compatible: usa MP4 (H.264 + AAC) o WebM (VP9/AV1 + Opus)", "at": "…" } | null } ] }
```

`video.status` ∈ `none | ready`; `pending.status` ∈ `uploading | processing`.

## DELETE `/teacher/courses/{courseId}/lessons/{lessonId}/video`

Quita el video vigente (clase «sin video»), borra sus objetos y emite `lesson.video.removed`. **204**.

## Cambios

- `PUT /teacher/courses/{courseId}/lessons/{lessonId}/video` (asignar UID de Stream) **se mantiene** solo si
  `VIDEO_STORAGE` no es `s3` (opción Stream); con `s3` responde 409 `VIDEO_UPLOAD_REQUIRED`.
- `POST /teacher/courses/{courseId}/submit` agrega a la respuesta `lessonsWithoutVideo: number` (no bloquea).
- Revisión de la Dirección (`GET /director/submissions…`): agrega `lessonsWithoutVideo`.
- `GET /internal/courses/{courseId}/outline`: cada clase agrega `videoPending: boolean` (hay una subida `processing`
  para la clase), para que el reproductor distinga «procesando» de «sin video». `GET /internal/lessons/by-video/{uid}`
  sin cambios.
- Al borrar clases (reemplazo del temario) o un curso, el catálogo emite `lesson.video.removed` por clase con video y
  borra sus objetos (vigente y pendientes).

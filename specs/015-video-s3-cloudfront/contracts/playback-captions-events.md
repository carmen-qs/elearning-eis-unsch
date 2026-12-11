# Contratos: reproducción (progress), subtítulos (ai-assistant) y eventos

## progress — `GET /progress/playback/courses/{courseId}/lessons/{lessonId}` (cambio)

Acceso: inscripción vigente (como hoy) **o** dueña del curso **o** Dirección (nuevo, vía `outline.teacherId` y rol).
**200** agrega `captionsUrl` y `kind`:

```json
{
  "lessonId": "…",
  "kind": "file",
  "url": "https://dxxxx.cloudfront.net/videos/{id}/video?Expires=…&Signature=…&Key-Pair-Id=…",
  "captionsUrl": "https://dxxxx.cloudfront.net/videos/{id}/captions.es.vtt?…",
  "embedUrl": null,
  "expiresAt": "…(+900 s)",
  "resumePositionSeconds": 0,
  "completed": false
}
```

`kind`: `file` (S3/CloudFront/MinIO) o `stream` (opción Cloudflare, `url` HLS). Sin video: 409
`VIDEO_NOT_AVAILABLE` «Esta clase aún no tiene video» (como hoy), o 409 `VIDEO_PROCESSING` «El video se está
procesando» si `outline.videoPending`. Sin acceso: 403 «No tienes acceso a este curso».

## progress — `POST /progress/courses/{courseId}/lessons/{lessonId}/complete` (nuevo)

Marca vista una clase **sin video** (FR-027). Inscripción vigente. **204**. 409 `LESSON_HAS_VIDEO` si la clase tiene
video (su avance sigue por latidos). Emite lo mismo que completar por latidos (incluido `course.completed`).

## ai-assistant — subtítulos (nuevo)

- `GET /ai/teacher/courses/{courseId}/captions` (dueña o Dirección) → **200**
  `{ "lessons": [{ "lessonId": "…", "status": "pending|running|ready|failed", "attempts": 2, "nextAttemptAt": "…", "lastError": "Límite diario del proveedor alcanzado" }] }`
- `POST /ai/teacher/courses/{courseId}/lessons/{lessonId}/captions/retry` (dueña o Dirección) → **202**; solo desde
  `failed` (409 `CAPTIONS_NOT_FAILED` en otro caso). Pone `attempts = 0`, `status = pending`.
- `POST /ai/webhooks/stream` se mantiene para la opción Stream (`CAPTIONS_PROVIDER=cloudflare`); con `storage`
  responde 404.

## Eventos en `catalog:events` (Redis Streams, vía outbox)

Mismo sobre que los eventos actuales del catálogo (`type`, `id`, `occurredAt`, `payload`).

| type                   | payload                                                                           | Productor → consumidores                                                                                                                                     |
| ---------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lesson.video.ready`   | `{ lessonId, courseId, videoId, durationSeconds, replacedVideoId: string\|null }` | catalog → ai-assistant (crea/reinicia `lesson_captions`). Los objetos de `replacedVideoId` los borra el trabajo de limpieza del catálogo (no un consumidor). |
| `lesson.video.removed` | `{ lessonId, courseId, videoId: string\|null }`                                   | catalog → ai-assistant (borra fragmentos, transcripción y fila de subtítulos)                                                                                |

Consumidor `ai-assistant` en grupo `ai-assistant`; idempotente por `(lessonId, videoId)`.

## Puertos nuevos o ampliados

```ts
// catalog
interface VideoStorage {
  presignPut(
    key: string,
    contentType: string,
    sizeBytes: number,
    ttlSeconds: number,
  ): Promise<string>;
  createMultipart(key: string, contentType: string): Promise<string /* uploadId */>;
  presignPart(
    key: string,
    uploadId: string,
    partNumber: number,
    ttlSeconds: number,
  ): Promise<string>;
  listParts(
    key: string,
    uploadId: string,
  ): Promise<Array<{ partNumber: number; etag: string; size: number }>>;
  completeMultipart(
    key: string,
    uploadId: string,
    parts: Array<{ partNumber: number; etag: string }>,
  ): Promise<void>;
  abortMultipart(key: string, uploadId: string): Promise<void>;
  head(key: string): Promise<{ sizeBytes: number; contentType: string } | null>;
  readRange(key: string, start: number, endInclusive: number): Promise<Uint8Array>;
  deletePrefix(prefix: string): Promise<void>;
}
interface MediaProbe {
  probe(
    read: (start: number, len: number) => Promise<Uint8Array>,
    size: number,
  ): Promise<{
    container: string;
    videoCodec: string | null;
    audioCodec: string | null;
    durationSeconds: number;
  }>;
}

// progress (amplía)
interface VideoSigner {
  sign(
    videoUid: string,
    ttlSeconds: number,
    now: Date,
  ): Promise<SignedPlayback /* + captionsUrl, kind */>;
}

// ai-assistant
interface AudioExtractor {
  extract(
    sourceUrl: string,
    partSeconds: number,
  ): AsyncIterable<{
    index: number;
    offsetSeconds: number;
    durationSeconds: number;
    bytes: Uint8Array;
    mime: string;
  }>;
}
interface Transcriber {
  transcribe(
    audio: Uint8Array,
    mime: string,
    language: 'es',
  ): Promise<Array<{ start: number; end: number; text: string }>>;
}
interface CaptionsStore {
  put(videoId: string, vtt: string): Promise<void>;
  remove(videoId: string): Promise<void>;
  sourceUrl(videoId: string): Promise<string>;
}
interface TranscriptionQuota {
  reserve(seconds: number, now: Date): Promise<{ ok: true } | { ok: false; retryAt: Date }>;
}
```

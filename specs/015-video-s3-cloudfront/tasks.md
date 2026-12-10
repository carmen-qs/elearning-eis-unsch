---
description: 'Tareas del video propio en S3 + CloudFront (015)'
---

# Tasks: Video propio en S3 + CloudFront

**Input**: Design documents from `/specs/015-video-s3-cloudfront/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: obligatorias (constitución IV y spec FR-022). En cada fase las pruebas se escriben primero y deben fallar
antes de implementar. Cada endpoint nuevo tiene prueba de integración.

**Organization**: por historia de usuario. Rutas relativas a la raíz del repositorio. Builds de imágenes **en
secuencia**. Commits en inglés (Conventional Commits). **Sin push** sin avisar. Nunca imprimir llaves.

Nombres de campos: `LessonVideo.*` = `catalog.lesson_videos` (data-model.md §1.2), `Lesson.videoUid` =
`catalog.lessons.stream_video_uid` (§1.1), `LessonCaptions.*` = `ai.lesson_captions` (§3.1).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: se puede hacer en paralelo (archivos distintos, sin dependencias pendientes)
- **[Story]**: historia de usuario (US1…US6)

---

## Phase 1: Setup

- [x] T001 Añadir dependencias: `@aws-sdk/client-s3` y `@aws-sdk/s3-request-presigner` en `services/catalog`, `services/progress` y `services/ai-assistant`; `mediainfo.js` en `services/catalog`; `@aws-sdk/cloudfront-signer` en `services/progress`; `ffmpeg-static` en `services/ai-assistant` (`pnpm add --filter …`), verificando `pnpm install --frozen-lockfile` y que el lockfile no cambie otras versiones
- [x] T002 [P] Añadir marcadores de data-model.md §5 a `.env.example` (`VIDEO_STORAGE`, `VIDEO_SIGNER`, `CAPTIONS_PROVIDER`, `TRANSCRIBER`, `S3_*`, `CLOUDFRONT_*`, `GROQ_API_KEY`, `VIDEO_MAX_BYTES`, `VIDEO_MAX_SECONDS`, `PLAYBACK_TTL_SECONDS`, `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`) solo con marcadores
- [x] T003 [P] Añadir `minio` (imagen con versión fija, volumen `minio-data`, puertos 9000/9001) y `minio-init` (`mc`: bucket `eis-videos` privado, regla de abortar multipart a 1 día) a `infra/docker-compose.yml`, con `MINIO_API_CORS_ALLOW_ORIGIN=http://localhost:3000,http://localhost:8080`, y variables `S3_*` en catalog, progress y ai-assistant (research R11)

---

## Phase 2: Foundational (bloquea todas las historias)

- [x] T004 Actualizar `services/catalog/openapi.yaml` con las rutas de contracts/catalog-video-upload.md (subidas, partes, estado, completar, cancelar, quitar video, `lessonsWithoutVideo`) antes de implementar
- [x] T005 [P] Actualizar `services/progress/openapi.yaml` (playback con `kind`, `captionsUrl`, acceso dueña/Dirección; `POST …/complete`) según contracts/playback-captions-events.md
- [x] T006 [P] Actualizar `services/ai-assistant/openapi.yaml` (estado y reintento de subtítulos; webhook de Stream solo con `CAPTIONS_PROVIDER=cloudflare`) según contracts/playback-captions-events.md
- [x] T007 Migración Prisma de catalog `services/catalog/prisma/migrations/*_lesson_videos/` con la tabla de data-model.md §1.2: `LessonVideo.id` (char 32), `LessonVideo.lessonId` (FK `lessons` ON DELETE CASCADE), `LessonVideo.courseId` (NOT NULL), `LessonVideo.status` (enum `LessonVideoStatus`), `LessonVideo.contentType`, `LessonVideo.sizeBytes` (CHECK 1…2 147 483 648), `LessonVideo.declaredDurationSeconds` (CHECK 1…3 600), `LessonVideo.durationSeconds` (CHECK ≤ 3 602), `LessonVideo.multipartUploadId`, `LessonVideo.partSizeBytes`, `LessonVideo.rejectionReason` (≤ 200), `LessonVideo.leaseUntil`, `LessonVideo.uploadExpiresAt`, `LessonVideo.createdBy`, `LessonVideo.readyAt` e índices; modelo en `services/catalog/prisma/schema.prisma`
- [x] T008 [P] Migración Prisma de ai-assistant `services/ai-assistant/prisma/migrations/*_lesson_captions/` con data-model.md §3.1: `LessonCaptions.lessonId` (PK), `LessonCaptions.courseId`, `LessonCaptions.videoId` (char 32), `LessonCaptions.status` (enum `CaptionsStatus`), `LessonCaptions.attempts` (CHECK 0…6), `LessonCaptions.nextAttemptAt`, `LessonCaptions.leaseUntil`, `LessonCaptions.durationSeconds`, `LessonCaptions.lastError` (≤ 200), `LessonCaptions.updatedAt`; modelo en `services/ai-assistant/prisma/schema.prisma`
- [x] T009 [P] Configuración: ampliar `services/catalog/src/infrastructure/config.ts` (`VIDEO_STORAGE`, `S3_*`, `VIDEO_MAX_BYTES`, `VIDEO_MAX_SECONDS`), `services/progress/src/infrastructure/config.ts` (`VIDEO_SIGNER` con `cloudfront|s3`, `CLOUDFRONT_*`, `S3_*`, `PLAYBACK_TTL_SECONDS` = 900) y `services/ai-assistant/src/infrastructure/config.ts` (`CAPTIONS_PROVIDER` con `storage`, `TRANSCRIBER`, `GROQ_API_KEY`, `S3_*`), con pruebas de configuración primero en cada `tests/config.test.ts` (falsos prohibidos en producción, variables obligatorias por modo)
- [x] T010 [P] Ampliar la redacción del logger compartido en `packages/shared/src/logger.ts` para `X-Amz-Signature`, `Signature=`, `Key-Pair-Id` y PEM, con prueba primero en `packages/shared/tests/logger.test.ts` (SC-007)

**Checkpoint**: contratos, esquemas y configuración listos.

---

## Phase 3: User Story 1 - La docente sube el video (Priority: P1) 🎯 MVP

**Goal**: subida directa (simple y multipart con reanudación), validación en el servidor y estados en el panel.

**Independent Test**: subir un MP4 en el panel local (MinIO) y verlo `listo`; archivos inválidos rechazados con su motivo.

### Tests for User Story 1 ⚠️

- [x] T011 [P] [US1] Pruebas de dominio en `services/catalog/tests/domain/lesson-video.test.ts`: transiciones válidas e inválidas de `LessonVideo.status`, límites de `LessonVideo.contentType`, `LessonVideo.sizeBytes` y `LessonVideo.declaredDurationSeconds`, cálculo de `LessonVideo.partSizeBytes` y del modo simple/multipart (data-model.md §1.2)
- [x] T012 [P] [US1] Pruebas de casos de uso en `services/catalog/tests/application/video-upload.test.ts` con `FakeVideoStorage`: crear (cancela otras `uploading`), partes (1–20, rango), estado con `ListParts`, completar (tamaño distinto → `UPLOAD_INCOMPLETE`), cancelar, permisos dueña/Dirección/otros (403), clase inexistente (404)
- [x] T013 [P] [US1] Pruebas del trabajo de validación en `services/catalog/tests/application/validate-video.test.ts` con `FakeProbe`: H.264+AAC y VP9+Opus → `ready` (actualiza `Lesson.videoUid` y `Lesson.durationSeconds` según data-model.md §1.1, outbox `lesson.video.ready` con `replacedVideoId`); H.265, duración > 3 602 s o contenedor falso → `rejected` con `LessonVideo.rejectionReason` en español y objeto borrado; vigente anterior intacto; _lease_ vencido se reclama
- [x] T014 [P] [US1] Pruebas del trabajo de limpieza en `services/catalog/tests/application/cleanup-videos.test.ts`: `uploading` con `LessonVideo.uploadExpiresAt` vencido → `expired` y objeto borrado; objetos de `replacedVideoId` borrados
- [x] T015 [P] [US1] Prueba de integración con MinIO real en `services/catalog/tests/integration/s3-video-storage.test.ts`: presign PUT, multipart (crear, presign de partes, subir, `ListParts`, completar, abortar), `head`, `readRange`, `deletePrefix`; un GET sin firma → 403
- [x] T016 [P] [US1] Prueba de integración en `services/catalog/tests/integration/mediainfo-probe.test.ts`: video de 20 s generado con `ffmpeg-static` (H.264+AAC y VP9+Opus) leído por rangos desde MinIO; duración ±0,5 s; tope de lectura de 32 MB
- [x] T017 [P] [US1] Pruebas HTTP (supertest) en `services/catalog/tests/http/video-upload.routes.test.ts` para cada ruta de contracts/catalog-video-upload.md, incluidos 401/403/404/409/422 y `PUT …/video` → 409 `VIDEO_UPLOAD_REQUIRED` con `VIDEO_STORAGE=s3`
- [x] T018 [P] [US1] Pruebas unitarias de la librería del navegador en `apps/web/tests/video-upload.test.ts`: validación local (tipo, 2 GB, 60 min), división en partes, reintento por parte, reanudación con `completedParts`, cancelación
- [x] T019 [P] [US1] e2e de UI en `apps/web/e2e/video.spec.ts` (gateway falso con endpoints de subida simulados): elegir archivo, avance accesible, rechazo de `.mov` sin subir, «procesando» → «listo», rechazo con motivo; axe en claro y oscuro

### Implementation for User Story 1

- [x] T020 [P] [US1] Dominio `services/catalog/src/domain/lesson-video.ts`: estados y transiciones de `LessonVideo.status`, límites y `partSizeFor(sizeBytes)` según data-model.md §1.2
- [x] T021 [P] [US1] Puertos `services/catalog/src/application/ports/video-storage.ts` y `media-probe.ts` según contracts/playback-captions-events.md
- [x] T022 [US1] Casos de uso `services/catalog/src/application/use-cases/teacher/video-upload.ts` (crear, partes, estado, completar, cancelar, quitar video con outbox `lesson.video.removed`) con permisos dueña/Dirección
- [x] T023 [US1] Trabajos `services/catalog/src/application/use-cases/jobs/validate-video.ts` (reclama con _lease_ `LessonVideo.leaseUntil`, sondea, `ready`/`rejected` en una transacción con outbox) y `cleanup-videos.ts`
- [x] T024 [P] [US1] Adaptadores `services/catalog/src/infrastructure/storage/s3-video-storage.ts` (cliente operativo con `S3_ENDPOINT` y prefirmador con `S3_PUBLIC_ENDPOINT`, `forcePathStyle` en MinIO) y `fake-video-storage.ts`
- [x] T025 [P] [US1] Adaptadores `services/catalog/src/infrastructure/media/mediainfo-probe.ts` (lectura por rangos, tope 32 MB, mensaje de _faststart_) y `fake-probe.ts`
- [x] T025a [US1] Al reemplazar el temario o borrar un curso, emitir `lesson.video.removed` por clase con video y borrar sus objetos antes del `CASCADE` (`services/catalog/src/application/use-cases/teacher/replace-syllabus.ts` y borrado de curso), con prueba primero en `services/catalog/tests/application/replace-syllabus-videos.test.ts`
- [x] T026 [US1] Repositorio Prisma `services/catalog/src/infrastructure/prisma/lesson-video-repository.ts` (lecturas del panel por réplica, escrituras al primario)
- [x] T027 [US1] Rutas `services/catalog/src/http/routes/video-upload.routes.ts` y cableado en `services/catalog/src/http/app.ts` y `src/main.ts`; tareas periódicas en `src/infrastructure/jobs/` (validación cada 10 s, limpieza cada 15 min); `PUT …/video` condicionado a `VIDEO_STORAGE`
- [x] T028 [US1] Librería `apps/web/src/lib/video-upload.ts` (duración con `<video>` de metadatos, simple/multipart, 3 partes en paralelo, `ETag`, reintento y reanudación) y componente `apps/web/src/components/VideoUpload.tsx` (avance `role="progressbar"`, cancelar, reintentar, mensajes en español, tokens del sistema de diseño)
- [x] T029 [US1] Integrar en `apps/web/src/components/TeacherPages.tsx`: reemplazar el campo de UID por `VideoUpload`, mostrar estado por clase (`GET …/videos`) y quitar video

> Nota de implementación (US1): las pruebas quedaron en `tests/unit/{domain,application}/` y
> `tests/integration/` (sondeo y almacenamiento juntos en `s3-video-storage.test.ts`; rutas HTTP contra
> Postgres y MinIO reales en `video-upload-routes.test.ts`); los casos de uso en `use-cases/video/`; los
> dobles en `tests/support/fakes/video.ts`; el componente web se llama `LessonVideos.tsx`. T025a se resolvió
> con disparadores en la base (`lessons_video_removed` y la cola `video_deletions`, data-model.md), así que
> reemplazar el temario o borrar un curso no necesita cambios en la aplicación. La limpieza corre cada 60 s.

- [x] T030 [US1] Ejecutar `pnpm --filter @eis/catalog test`, `test:integration`, `pnpm --filter @eis/web test` y e2e; lint y typecheck; commit `feat(catalog): direct S3 video upload with server-side validation` y `feat(web): video upload in teacher panel`

**Checkpoint**: US1 funciona sola en local.

---

## Phase 4: User Story 2 - El alumno ve el video protegido (Priority: P1)

**Goal**: URL firmada de 15 min (CloudFront / MinIO), acceso dueña/Dirección, subtítulos y renovación sin corte.

**Independent Test**: inscrito reproduce; no inscrito 403; URL vencida 403; dueña y Dirección ven.

### Tests for User Story 2 ⚠️

- [x] T031 [P] [US2] Pruebas en `services/progress/tests/infrastructure/cloudfront-signer.test.ts`: firma _canned_ verificable con la llave pública de prueba, `Expires` = ahora + 900 s, `captionsUrl` para `captions.es.vtt`, `kind = file`; la llave nunca aparece en errores
- [x] T032 [P] [US2] Pruebas de integración en `services/progress/tests/integration/s3-presign-signer.test.ts` con MinIO: GET firmado → 200/206 con `Range`; tras vencer → 403
- [x] T033 [P] [US2] Pruebas del caso de uso en `services/progress/tests/application/playback.test.ts`: dueña (`outline.teacherId`) y Dirección acceden sin inscripción; otros 403; sin video → `VIDEO_NOT_AVAILABLE`
- [x] T034a [P] [US2] Prueba HTTP en `services/progress/tests/http/playback.routes.test.ts`: respuesta con `kind` y `captionsUrl`, dueña/Dirección 200, no inscrito 403, `VIDEO_NOT_AVAILABLE` y `VIDEO_PROCESSING` 409 (contracts/playback-captions-events.md)
- [x] T034 [P] [US2] e2e de UI en `apps/web/e2e/reproductor.spec.ts`: video de archivo sin hls.js, `<track>` con `crossorigin`, renovación a `expiresAt − 60 s` conservando `currentTime` (reloj simulado), «Esta clase aún no tiene video» y «El video se está procesando»

### Implementation for User Story 2

- [x] T035 [P] [US2] Adaptador `services/progress/src/infrastructure/video/cloudfront-signer.ts` (`@aws-sdk/cloudfront-signer`, `CLOUDFRONT_DOMAIN`, `CLOUDFRONT_KEY_PAIR_ID`, `CLOUDFRONT_PRIVATE_KEY`)
- [x] T036 [P] [US2] Adaptador `services/progress/src/infrastructure/video/s3-presign-signer.ts` (MinIO, `S3_PUBLIC_ENDPOINT`)
- [x] T037 [US2] Ampliar `services/progress/src/application/ports/index.ts` (`SignedPlayback.captionsUrl`, `kind`) y `use-cases/playback.ts` (acceso dueña/Dirección, TTL 900); adaptar `cloudflare-signer.ts` y `fake-signer.ts` (`kind = stream`/`file`); cablear según `VIDEO_SIGNER` en `src/main.ts`
- [x] T037a [US2] `videoPending` en el temario interno de catalog (`services/catalog/src/infrastructure/prisma/lesson-video-store.ts` y su prueba) y error `VIDEO_PROCESSING` en `services/progress/src/application/use-cases/playback.ts`
- [x] T038 [US2] Reproductor en `apps/web/src/components/Learn.tsx`: `kind = file` sin hls.js, `<track kind="subtitles" srclang="es">`, renovación sin corte, estados sin video/procesando con texto en español
- [x] T038a [US2] Enlace «Ver clase» desde el panel docente y la revisión de la Dirección hacia `/aprender/[slug]?clase=…` (`apps/web/src/components/TeacherPages.tsx`, páginas de Dirección), con prueba e2e en `apps/web/e2e/docente-direccion.spec.ts`

> Nota de implementación (US2): pruebas en `tests/unit/{application,infrastructure}/` y
> `tests/integration/{progress,s3-presign-signer}.test.ts`. La «Ver clase» solo aparece en cursos **publicados**:
> `/aprender` carga el curso del catálogo público, así que la revisión de la Dirección (cursos en revisión) no
> enlaza todavía; queda como mejora. Si el reloj del equipo va adelantado, el reproductor renueva como mucho cada
> 30 s (las e2e lo encontraron). `POST …/complete` se retiró del OpenAPI de progress hasta US6.

- [x] T039 [US2] Ejecutar pruebas de progress y web; commit `feat(progress): CloudFront and S3 signed playback for owners and enrolled students` y `feat(web): file video player with captions and URL renewal`

---

## Phase 5: User Story 3 - Subtítulos automáticos para el asistente (Priority: P2)

**Goal**: trabajo en segundo plano con cuota, candado y reintentos; VTT con minutos absolutos; ingesta en el RAG.

**Independent Test**: con transcriptor falso, un video `listo` termina con subtítulos y el asistente cita el minuto.

### Tests for User Story 3 ⚠️

- [x] T040 [P] [US3] Pruebas de dominio en `services/ai-assistant/tests/domain/vtt.test.ts`: segmentos de varias partes con desfase → tiempos absolutos, formato WebVTT válido, texto vacío → VTT sin cues
- [x] T041 [P] [US3] Pruebas de dominio en `services/ai-assistant/tests/domain/retry-policy.test.ts`: esperas de `LessonCaptions.nextAttemptAt` (1 min, 5 min, 15 min, 1 h, 4 h, 12 h), tope `LessonCaptions.attempts` = 6 → `failed`, aplazamiento por cuota sin sumar intento (data-model.md §3.1)
- [x] T042 [P] [US3] Pruebas en `services/ai-assistant/tests/infrastructure/transcription-quota.test.ts` (Redis real de pruebas): reserva con mínimo 10 s, topes 7 200 s/h, 28 800 s/día y 2 000 solicitudes/día, `retryAt` correcto (data-model.md §3.2)
- [x] T043 [P] [US3] Pruebas del caso de uso en `services/ai-assistant/tests/application/transcribe-lesson.test.ts` con falsos: éxito → VTT guardado, `LessonCaptions.status = ready` e ingesta llamada con `execute` (curso en borrador incluido); error del proveedor → reintento; 429 → `retry-after`; `LessonCaptions.lastError` sin llaves ni URLs; video reemplazado durante el trabajo → descarta el resultado
- [x] T044 [P] [US3] Pruebas del consumidor en `services/ai-assistant/tests/infrastructure/catalog-events-consumer.test.ts`: `lesson.video.ready` crea o reinicia la fila (idempotente por `lessonId`+`videoId`); `lesson.video.removed` borra fragmentos, transcripción, fila y VTT
- [x] T045 [P] [US3] Prueba de integración en `services/ai-assistant/tests/integration/ffmpeg-audio-extractor.test.ts`: video de 25 s desde MinIO con partes de 10 s → 3 partes Opus con desfases 0/10/20 y < 25 MB
- [x] T046 [P] [US3] Prueba de contrato en `services/ai-assistant/tests/infrastructure/groq-whisper.test.ts` con servidor HTTP falso: multipart con `model=whisper-large-v3-turbo`, `language=es`, `response_format=verbose_json`; 429 con `retry-after`; la llave solo en la cabecera
- [x] T047 [P] [US3] Pruebas HTTP en `services/ai-assistant/tests/http/captions.routes.test.ts`: estado y reintento (dueña/Dirección 200/202; otros 403; reintento fuera de `failed` → 409); webhook de Stream → 404 con `CAPTIONS_PROVIDER=storage`

### Implementation for User Story 3

- [x] T048 [P] [US3] Dominio `services/ai-assistant/src/domain/vtt.ts` y `retry-policy.ts`
- [x] T049 [P] [US3] Puertos en `services/ai-assistant/src/application/ports/index.ts`: `AudioExtractor`, `Transcriber`, `CaptionsStore`, `TranscriptionQuota`, `TranscriptionLock`
- [x] T050 [US3] Caso de uso `services/ai-assistant/src/application/use-cases/transcribe-lesson.ts` y `captions-admin.ts` (estado y reintento con `CourseOwners`)
- [x] T051 [P] [US3] Adaptadores `services/ai-assistant/src/infrastructure/media/ffmpeg-audio-extractor.ts`, `transcription/groq-whisper.ts`, `transcription/fake-transcriber.ts` (determinista), `storage/storage-captions.ts` (`CaptionsClient` + `CaptionsStore`)
- [x] T052 [P] [US3] Adaptadores Redis `services/ai-assistant/src/infrastructure/redis/transcription-quota.ts` y `transcription-lock.ts`
- [x] T053 [US3] Consumidor `services/ai-assistant/src/infrastructure/prisma/catalog-events-consumer.ts` (grupo `ai-assistant` sobre `catalog:events`) y trabajador `src/infrastructure/jobs/transcription-worker.ts` (_lease_ `LessonCaptions.leaseUntil` de 30 min renovable); rutas en `src/http/routes/ai.routes.ts`; cableado en `src/main.ts`
- [x] T054 [US3] Mostrar el estado de subtítulos y «Reintentar subtítulos» en `apps/web/src/components/TeacherPages.tsx`
> Nota de implementación (US3): pruebas en `tests/unit/{domain/captions,application/transcribe-lesson,
> infrastructure/groq-whisper}.test.ts` y `tests/integration/captions.test.ts` (Redis, MinIO y ffmpeg reales). Las
> esperas son 1 min, 5 min, 15 min, 1 h y 4 h; al sexto fallo queda `failed` (el tope `attempts ≤ 6` no deja usar
> la de 12 h). El estado se lista por curso (`GET /teacher/courses/{id}/captions`) y el reintento devuelve
> `CAPTIONS_NOT_FAILED`. **Hallazgo**: el ffmpeg estático se cae (SIGSEGV) al resolver nombres de host; el extractor
> usa un puente HTTP en 127.0.0.1 (Node hace DNS, TLS y rangos). El temario interno del catálogo acepta
> `include=unpublished` para que la dueña vea el estado de cursos en borrador.

- [x] T055 [US3] Ejecutar pruebas de ai-assistant y web; commit `feat(ai-assistant): Whisper captions via Groq with quota, retries and RAG ingestion`

---

## Phase 6: User Story 4 - Desarrollo local igual de real (Priority: P2)

**Goal**: flujo completo en local con MinIO y prueba e2e de sistema.

**Independent Test**: `e2e/sistema/video.spec.ts` en verde contra la pila local.

- [x] T056 [US4] e2e de sistema `apps/web/e2e/sistema/video.spec.ts` + proyecto `sistema` en `apps/web/playwright.config.ts` (no corre en el e2e hermético): docente sube MP4 generado → `listo` → alumno reproduce → subtítulos `listo` (transcriptor falso) → pregunta al asistente con cita → GET sin firma a MinIO → 403
- [x] T057 [US4] Configurar `.env` local de ejemplo en `.env.example` (`VIDEO_SIGNER=s3`, `CAPTIONS_PROVIDER=storage`, `TRANSCRIBER=fake`) y documentar en `services/*/README.md`
- [x] T058 [US4] Añadir MinIO como servicio del job de integración en `.github/workflows/ci.yml` (contenedor con versión fija, bucket creado en el paso previo) — **no hace falta**: las pruebas de integración que usan MinIO
  (`catalog`, `progress`, `ai-assistant`) levantan su propio contenedor `bitnamilegacy/minio:2025.4.22` con
  Testcontainers, igual que Postgres y Redis; el job de CI ya corre `test:integration` con Docker.
- [ ] T059 [US4] Reconstruir **en secuencia** las imágenes de catalog, progress, ai-assistant y web (`.local-evidencias/dc.sh up -d --build <svc>`), ejecutar el e2e de sistema y commit `test(web): end-to-end upload, playback and assistant flow on local MinIO`

> Nota (US4, 2026-12-10): la e2e de sistema pasó (27 s) contra la pila local con imágenes nuevas de catalog, progress y
> web y `LLM_PROVIDER=fake`. Encontró dos errores, ya corregidos con pruebas: (1) progress guardaba el temario 5 min y
> el alumno veía «sin video» tras quedar listo → si la clase no tiene video se relee el temario (máx. 1 vez cada 10 s
> por curso); (2) los 30 `lesson.video.removed` de la migración demo traen UIDs de Stream y ai-assistant reintentaba sin
> fin, frenando el lote → no se toca el almacén con ids que no son de 32 hex, cada mensaje falla por separado y el
> grupo se recrea tras `NOGROUP`. **Pendiente**: reconstruir la imagen de ai-assistant con esa corrección (Docker
> Desktop falló con `error getting credentials` en WSL) y confirmar que quedan 0 mensajes pendientes en el grupo.

---

## Phase 7: User Story 5 - Infraestructura de video en la nube (Priority: P2)

**Goal**: `video.tf`, IAM mínimo, llave en SSM, costo y borrado; 013 sin Stream.

**Independent Test**: `elearning.sh validar` y `plan` en verde con los recursos de video; nada se crea en AWS en esta fase.

- [ ] T060 [P] [US5] Pruebas `infra/aws/terraform/tests/video.tftest.hcl` (proveedores simulados) según contracts/ops-cli-terraform.md: sin acceso público, política solo para CloudFront con `AWS:SourceArn`, CORS de un solo origen, IAM sin `s3:*`, `trusted_key_groups`, etiquetas, sin `aliases`, y `force_destroy = true` en el bucket para que `destruir` borre los videos (FR-024)
- [ ] T061 [P] [US5] Pruebas del CLI en `infra/aws/scripts/tests/llave-video.test.sh` (aws simulado): genera, sube privada como SecureString vía `file://`, no imprime la llave (solo prefijo y longitud), borra temporales, no regenera si existe
- [ ] T062 [US5] `infra/aws/terraform/video.tf` (research R12), salidas en `outputs.tf`, variables de entorno en `ecs.tf` (`VIDEO_STORAGE=s3`, `VIDEO_SIGNER=cloudfront`, `CAPTIONS_PROVIDER=storage`, `TRANSCRIBER=groq`, `S3_BUCKET`, `CLOUDFRONT_*`), permisos de tarea en `iam.tf`; en `locals.tf` quitar secretos de Stream y añadir `CLOUDFRONT_PRIVATE_KEY` (origen `llave-video`) y `GROQ_API_KEY`
- [ ] T063 [US5] `infra/aws/scripts/lib/ordenes-video.sh` (`llave-video [--rotar]`); `crear` la llama si falta; `secretos` omite `CLOUDFRONT_PRIVATE_KEY`; `estado` muestra GB del bucket; ayuda actualizada en `elearning.sh`
- [ ] T064 [US5] Fila «Video (S3 + CloudFront)» en `infra/aws/scripts/lib/costo.py`, `infra/aws/servicios.json` y `infra/aws/precios-us-east-1.json`, con prueba en `infra/aws/scripts/tests/`
- [ ] T065 [US5] Ejecutar `elearning.sh validar` y un `plan` de solo lectura; commit `feat(infra): private S3 bucket and CloudFront signed delivery for lesson videos`

---

## Phase 8: User Story 6 - Cursos demo sin video falso (Priority: P3)

**Goal**: clases demo «sin video», marcado manual y avisos.

**Independent Test**: tras migrar, 0 clases con IDs de prueba; marcar vista funciona solo sin video.

- [x] T066 [P] [US6] Prueba de la migración en `services/catalog/tests/integration/demo-sin-video.test.ts`: `Lesson.videoUid` con patrón `^demo[A-Za-z0-9]*x$` → NULL y un `lesson.video.removed` por clase en el outbox; idempotente; otras clases intactas (data-model.md §1.3)
- [x] T067 [P] [US6] Pruebas en `services/progress/tests/application/complete-lesson.test.ts` y `tests/http/complete.routes.test.ts`: sin video → completa y emite como por latidos; con video → 409 `LESSON_HAS_VIDEO`; sin inscripción → 403
- [x] T068 [P] [US6] Pruebas de `lessonsWithoutVideo` en `services/catalog/tests/http/submit.routes.test.ts` y en la revisión de la Dirección
- [x] T069 [US6] Migración `services/catalog/prisma/migrations/*_demo_sin_video/migration.sql`; caso de uso y ruta `services/progress/src/application/use-cases/complete-lesson.ts` (y volver a documentar `POST …/complete` en `services/progress/openapi.yaml`: se retiró en US2 para que el contrato reflejara solo rutas existentes); `lessonsWithoutVideo` en el envío y la revisión
- [x] T070 [US6] Web: botón «Marcar como vista» en clases sin video (`apps/web/src/components/Learn.tsx`), aviso al enviar (`TeacherPages.tsx`) y número en la revisión de la Dirección; quitar asignación de IDs en `.local-evidencias/seed-demo.mjs` (no versionado)
- [x] T071 [US6] Aplicar la migración en la base local, verificar 0 clases con IDs de prueba y commit `feat(catalog,progress,web): mark demo lessons without video and allow manual completion`

> Nota de implementación (US6): pruebas en `services/catalog/tests/integration/{demo-sin-video,publication-flow}.test.ts`
> y `services/progress/tests/{unit/application/use-cases,integration/progress,integration/openapi-contract}.test.ts`.
> «Marcar como vista» registra un latido al final de la clase, así el volcado emite lo mismo que al verla (incluido
> `course.completed`); clases con video o en proceso → 409 `LESSON_HAS_VIDEO`. `lessonsWithoutVideo` va en el
> detalle del curso del panel (respuesta del envío), en el de la Dirección y en su bandeja. Migración aplicada en la
> base local el 2026-12-10: 30 clases demo → 0 con IDs de prueba, 30 eventos `lesson.video.removed` en el outbox.

---

## Phase 8b: Revisión de la Dirección con video (FR-030, agregado el 2026-12-10)

**Goal**: la Dirección ve los videos de un curso en revisión desde su pantalla de revisión, con la misma firma y
control de acceso. **Independent Test**: e2e en la revisión de la Dirección; un alumno u otra docente no obtienen enlace.

- [x] T071a [P] [US2] Pruebas primero: catalog `tests/integration/lesson-video.test.ts` (`GET /internal/courses/{id}/outline?review=1` devuelve cursos en revisión solo con el token interno; sin `review` siguen 404); progress `tests/unit/application/use-cases.test.ts` y `tests/integration/progress.test.ts` (Dirección reproduce una clase de un curso en revisión; alumno, otra docente y la dueña → 403/404)
- [x] T071b [US2] catalog: parámetro `review=1` en el temario interno (`lesson-video-store.ts`, `lessons.routes.ts`, `openapi.yaml`) para cursos `in_review`; progress: `OutlineSource.get(courseId, {review})` con caché aparte, usado solo cuando el rol es `director` (`http-outline-source.ts`, `playback.ts`)
- [x] T071c [US2] web: reproductor reutilizable `apps/web/src/components/LessonPlayer.tsx` (firma, renovación y subtítulos de `Learn.tsx`) y su uso en la revisión de la Dirección (`apps/web/src/components/DirectorPages.tsx`): lista de clases del curso con «Ver video»
- [x] T071d [US2] e2e `apps/web/e2e/docente-direccion.spec.ts`: la Dirección reproduce una clase de un curso en revisión (URL firmada, `<track>`), axe en claro y oscuro; commit `feat(catalog,progress,web): let Dirección watch videos of courses under review`

> Nota de implementación (8b): en lugar de `review=1` se usa `include=unpublished` (el mismo parámetro que usa
> ai-assistant), que devuelve el `status` del curso. Es solo entre servicios: `X-Internal-Token` (401 sin él, aun con
> sesión de alumno, docente o Dirección) y nginx responde 404 a `/api/*/internal/` (`tests/integration/
> gateway-internal.test.ts`, plantillas dev y apps). progress lo pide solo con rol `director`, guarda una copia de 30 s
> aparte (`progress:outline:review:{id}`) y acepta solo `in_review` y `published`; alumno → 404, la dueña y otra
> docente → 403, anónimo → 401. El reproductor quedó en `LessonPlayer.tsx` y lo usan `/aprender` y la revisión.

---

## Phase 9: Polish & Cross-Cutting Concerns

- [ ] T072 [P] Escribir `docs/adr/ADR-024-video-propio-s3-cloudfront.md`: motivo (costo de Stream, credenciales), seguridad (OAC, firmas de 15 min, llave en SSM, IAM), trade-off sin calidad adaptativa ni DRM, cuota de Groq y alternativas
- [ ] T073 [P] Actualizar `docs/runbook-despliegue.md` y `specs/013-despliegue-aws-cloudflare/quickstart.md` (sin Stream, `llave-video`, verificación de 403 sin firma) y los README de catalog, progress, ai-assistant y web
- [ ] T074 Búsqueda automática de llaves (SC-007) en CI: patrón de PEM privado, `X-Amz-Signature`, `gsk_` en `.github/workflows/ci.yml` sobre el repositorio
- [ ] T075 Verificación final en secuencia: `pnpm lint`, `pnpm typecheck`, unitarias, integración (MinIO), e2e hermético, e2e de sistema y builds de las 8 imágenes **una por una**; `pnpm format` en archivos tocados
- [ ] T075a Medir y anotar en `.local-evidencias/015/metricas.md`: SC-001 (500 MB a «listo», con límite de subida de 20 Mbps simulado en Chromium), SC-003 (inicio < 3 s y salto < 2 s a 10 Mbps simulados) y SC-005 (≥ 95 % de citas a ±5 s con un video con voz y `TRANSCRIBER=groq`, 20 preguntas con minuto conocido); repetir SC-001/SC-003 en la nube al retomar 013
- [ ] T076 Commit `docs(infra): ADR-024 and runbook for self-hosted video`; **sin push**; resumen a la estudiante para retomar 013 (secretos → imágenes → migrar → encender → humo)

---

## Dependencies & Execution Order

- **Setup (F1)** → **Foundational (F2)** → historias.
- **US1 (F3)** primero (MVP). **US2 (F4)** necesita un video `listo` (US1) para probar en local, pero sus firmadores y
  pruebas pueden avanzar en paralelo con US1. **US3 (F5)** depende del evento `lesson.video.ready` (T023).
  **US4 (F6)** depende de US1–US3. **US5 (F7)** es independiente del código de servicios (solo infra) y puede ir en
  paralelo desde F2. **US6 (F8)** depende de F2 (y de T022 para `lesson.video.removed`).
- **Polish (F9)** al final.

## Parallel Opportunities

- F2: T005, T006, T008, T009, T010 a la vez; T004 antes que T007 solo por orden de revisión.
- US1: todas las pruebas T011–T019 a la vez; luego T020, T021, T024, T025 a la vez.
- US3: pruebas T040–T047 a la vez; T048, T049, T051, T052 a la vez.
- US5 (T060–T064) en paralelo con US1–US3 (archivos distintos). Builds siempre en secuencia.

## Implementation Strategy

1. MVP = F1 + F2 + US1 + US2: la docente sube y el alumno ve, en local. Parada y resumen.
2. US3 (subtítulos) y US4 (e2e de sistema). Parada y resumen.
3. US5 (infra, sin crear nada) y US6 (demo). Parada y resumen.
4. Pulido y verificación. Sin push hasta que la estudiante lo apruebe; luego se retoma 013 con la nueva estimación.

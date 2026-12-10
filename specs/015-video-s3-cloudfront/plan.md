# Implementation Plan: Video propio en S3 + CloudFront

**Branch**: `015-video-s3-cloudfront` | **Date**: 2026-12-09 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/015-video-s3-cloudfront/spec.md`

## Summary

Reemplazar a Cloudflare Stream por almacenamiento propio, sin cambiar la arquitectura de servicios:

- **Subida** (catalog): la docente pide un permiso de subida; el navegador sube **directo** al bucket con URL
  prefirmada (simple ≤ 100 MB, multipart con reanudación > 100 MB). El catálogo valida tipo, códecs y duración real
  con `mediainfo.js` leyendo solo rangos del archivo, y deja el video `listo` o `rechazado`.
- **Reproducción** (progress): URL firmada de **CloudFront** (OAC, bucket privado) de 15 min, solo para inscritos,
  dueña o Dirección; el reproductor la renueva sin cortar. Subtítulos con la misma firma.
- **Subtítulos** (ai-assistant): el evento `lesson.video.ready` (outbox → `catalog:events`) crea un trabajo; una
  tarea en segundo plano extrae el audio con `ffmpeg-static`, transcribe con **Whisper en Groq** por partes de 10 min
  respetando la cuota gratuita, guarda el `.vtt` y lo ingiere en el RAG con los minutos absolutos. Si falla, el video
  se ve igual y se reintenta (6 intentos en 24 h, luego manual).
- **Local**: MinIO en docker compose; el mismo adaptador S3; firmas prefirmadas de 15 min.
- **Nube**: `video.tf` (bucket, OAC, distribución, _key group_, CORS solo del dominio, IAM mínimo, etiquetas). La
  llave privada la genera `elearning.sh llave-video` directo a SSM (nunca en repo, estado ni pantalla).
- **Datos demo**: migración que deja «sin video» las clases con IDs de prueba y avisa al asistente; marcado manual
  de clases sin video para no bloquear progreso ni certificados.

Decisiones y alternativas: [research.md](research.md). Datos: [data-model.md](data-model.md). Contratos:
[contracts/](contracts/).

### Costos (detalle en [research.md R12](research.md#r12-infraestructura-terraform-spec-013))

| Concepto                                                      | Supuesto demo                                                        | US$ / mes                                                       |
| ------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------- |
| S3 Standard                                                   | 20 GB guardados                                                      | ≈ 0,46                                                          |
| Peticiones S3 (subida, lecturas de CloudFront y del catálogo) | < 100 k                                                              | < 0,05                                                          |
| CloudFront                                                    | ≤ 200 GB y ≤ 2 M peticiones (nivel gratuito permanente: 1 TB y 10 M) | 0,00                                                            |
| Groq Whisper                                                  | plan gratuito (≤ 8 h de audio/día)                                   | 0,00                                                            |
| **Total video**                                               |                                                                      | **≈ 0,50 / mes (≈ 0,02 / día, también con el entorno apagado)** |

Además, **sin Cloudflare Stream** (suscripción que ya no hace falta). El cómputo de 013 no cambia: la validación y
la transcripción corren dentro de catalog y ai-assistant (sin servicio nuevo). `destruir` borra el bucket con sus
videos (`force_destroy`), la distribución, el _key group_ y los parámetros SSM de la llave.

## Technical Context

**Language/Version**: TypeScript (strict), Node 22; Terraform ≥ 1.10 (provider aws ~> 6.0); Bash (CLI 013).

**Primary Dependencies**: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/cloudfront-signer`
(catalog/progress/ai-assistant según rol); `mediainfo.js` (catalog); `ffmpeg-static` (ai-assistant); Groq API
compatible con OpenAI (`/openai/v1/audio/transcriptions`, `fetch` nativo); Next.js 16 + `<video>` nativo (sin
hls.js para archivos); MinIO (local).

**Storage**: PostgreSQL 16 (`catalog.lesson_videos`, `ai.lesson_captions`), Redis 7 (candado y cuota), S3 / MinIO
(objetos).

**Testing**: Vitest (unitarias e integración con MinIO), supertest, Playwright (UI con gateway falso + `e2e/sistema`
contra la pila local), `terraform test`, shellcheck.

**Target Platform**: Linux (contenedores en ECS Fargate y Docker dentro de WSL); navegadores modernos (Chrome, Edge,
Firefox, Safari ≥ 16).

**Project Type**: monorepo web + microservicios (existente).

**Performance Goals**: inicio del video < 3 s y salto < 2 s a 10 Mbps (SC-003); 500 MB listos < 10 min a 20 Mbps
(SC-001); 30 min de clase con subtítulos < 15 min (SC-004).

**Constraints**: servicios sin estado (los bytes del video nunca pasan por ellos); costo en nivel gratuito; cuota de
Groq (7 200 s/h, 28 800 s/día, 20 RPM, 2 000/día, 25 MB); llaves solo en SSM/`.env`; zona Cloudflare compartida (sin
subdominios nuevos).

**Scale/Scope**: demo con ≤ 20 GB de video; 3 servicios cambian (catalog, progress, ai-assistant) + web + infra.

## Constitution Check

| Principio              | Cumplimiento                                                                                                                                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I. Sin estado          | ✅ Bytes directo navegador ↔ S3/CloudFront; trabajos con _lease_ en Postgres y candado/cuota en Redis; cualquier instancia retoma.                                                                          |
| II. Hexagonal          | ✅ Puertos `VideoStorage`, `MediaProbe`, `VideoSigner`, `AudioExtractor`, `Transcriber`, `CaptionsStore`, `TranscriptionQuota`; adaptador real y falso para cada uno; Stream queda como adaptador opcional. |
| III. Spec primero      | ✅ spec → plan → tasks; implementación solo con aprobación.                                                                                                                                                 |
| IV. Prueba primero     | ✅ Tareas de prueba antes de cada adaptador/caso de uso; integración por endpoint nuevo; e2e de sistema.                                                                                                    |
| V. Contratos primero   | ✅ `openapi.yaml` de catalog, progress y ai-assistant se actualizan antes del código ([contracts/](contracts/)).                                                                                            |
| VI. Datos por servicio | ✅ `lesson_videos` en catalog, `lesson_captions` en ai; comunicación por eventos y API; lecturas del panel por réplica.                                                                                     |
| VII. Seguridad         | ✅ Bucket privado + OAC; URLs firmadas de 15 min; permisos de subida por clase y tamaño; validación en el borde y en el servidor; llaves en SSM; IAM mínimo.                                                |
| VIII. UX               | ✅ Mensajes en español, avance accesible (`role="progressbar"`), axe en ambos modos, subtítulos para accesibilidad.                                                                                         |
| IX. Observabilidad     | ✅ Logs JSON con id de petición y de trabajo; sin URLs firmadas ni llaves en logs.                                                                                                                          |
| X. Simplicidad y costo | ✅ Sin servicio nuevo, sin transcodificación, nivel gratuito. Complejidades justificadas abajo.                                                                                                             |

**Re-evaluación post-diseño**: sin violaciones.

## Project Structure

### Documentation (this feature)

```text
specs/015-video-s3-cloudfront/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── catalog-video-upload.md
│   ├── playback-captions-events.md
│   └── ops-cli-terraform.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks
```

### Source Code (repository root)

```text
services/catalog/
├── prisma/schema.prisma + migrations/…_lesson_videos/, …_demo_sin_video/
├── src/domain/lesson-video.ts                       # estados, límites, tamaño de parte
├── src/application/ports/video-storage.ts, media-probe.ts
├── src/application/use-cases/teacher/video-upload.ts (crear, partes, estado, completar, cancelar, quitar)
├── src/application/use-cases/jobs/validate-video.ts, cleanup-videos.ts
├── src/infrastructure/storage/s3-video-storage.ts, fake-video-storage.ts
├── src/infrastructure/media/mediainfo-probe.ts, fake-probe.ts
├── src/http/routes/video-upload.routes.ts
└── openapi.yaml
services/progress/
├── src/infrastructure/video/cloudfront-signer.ts, s3-presign-signer.ts   (+ cloudflare/fake existentes)
├── src/application/use-cases/playback.ts (dueña/Dirección, captionsUrl), complete-lesson.ts
└── openapi.yaml
services/ai-assistant/
├── prisma/schema.prisma + migrations/…_lesson_captions/
├── src/domain/vtt.ts (armado con desfases), retry-policy.ts
├── src/application/use-cases/transcribe-lesson.ts, captions-admin.ts
├── src/infrastructure/media/ffmpeg-audio-extractor.ts
├── src/infrastructure/transcription/groq-whisper.ts, fake-transcriber.ts
├── src/infrastructure/storage/storage-captions.ts (CaptionsClient + CaptionsStore)
├── src/infrastructure/redis/transcription-quota.ts, transcription-lock.ts
├── src/infrastructure/prisma/catalog-events-consumer.ts
├── src/infrastructure/jobs/transcription-worker.ts
└── openapi.yaml
apps/web/
├── src/components/VideoUpload.tsx (+ lib/video-upload.ts: partes, reanudación, validación local)
├── src/components/TeacherPages.tsx (estado de video y subtítulos; aviso al enviar)
├── src/components/Learn.tsx (archivo + track + renovación; «sin video» + marcar vista)
├── e2e/video.spec.ts (gateway falso) · e2e/sistema/video.spec.ts (pila local)
infra/
├── docker-compose.yml (minio, minio-init; variables S3 por servicio)
├── aws/terraform/video.tf, locals.tf (secretos), ecs.tf (env), iam.tf, outputs.tf, tests/video.tftest.hcl
├── aws/scripts/lib/ordenes-video.sh (llave-video), ordenes-entorno.sh (crear/secretos), costo.py, servicios.json
docs/adr/ADR-024-video-propio-s3-cloudfront.md
docs/roadmap-specs.md (hecho)
```

**Structure Decision**: se amplían los servicios existentes según su dominio (catalog = contenido y subida, progress
= acceso y reproducción, ai-assistant = subtítulos y RAG). Sin paquete ni servicio nuevos.

## Fases de implementación (para /speckit-tasks)

1. **Base**: contratos en los 3 `openapi.yaml`; variables y marcadores en `.env.example`; MinIO en compose; esquemas
   y migraciones (`lesson_videos`, `lesson_captions`); dependencias.
2. **US1 subida** (P1): dominio + casos de uso + adaptadores S3/mediainfo + rutas + trabajos de validación y
   limpieza; componente `VideoUpload` y estado en el panel. Commit `feat(catalog,web)…`.
3. **US2 reproducción** (P1): firmadores CloudFront y S3, acceso dueña/Dirección, `captionsUrl`; reproductor con
   archivo, `<track>` y renovación; «sin video». Commit.
4. **US3 subtítulos** (P2): consumidor de eventos, trabajo con _lease_, cuota y candado, ffmpeg, Groq, VTT, ingesta,
   endpoints de estado y reintento; estado en el panel. Commit.
5. **US4 local y e2e de sistema** (P2): e2e `sistema/video.spec.ts`, integración con MinIO en CI. Commit.
6. **US5 nube** (P2): `video.tf`, IAM, `llave-video`, `crear`/`secretos`/`costo`/`estado`, `terraform test`; quitar
   exigencia de Stream. Commit `feat(infra)…` (sin crear nada en AWS).
7. **US6 datos demo** (P3): migración «sin video», marcado manual, aviso al enviar y en revisión; `seed-demo.mjs`.
8. **Pulido**: ADR-024, README de servicios, runbook de 013, verificación completa (lint, typecheck, unitarias,
   integración, e2e, builds de imágenes en secuencia). Commit `docs…`. **Sin push** sin aviso.

Luego se retoma 013 (secretos → imágenes → migrar → encender → humo) con la nueva estimación de costo.

## Riesgos y mitigaciones

| Riesgo                                                               | Mitigación                                                                                                                           |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Archivos con `moov` al final y 2 GB: el sondeo lee mucho             | `mediainfo.js` pide rangos; tope de lectura 32 MB, si no alcanza → `rechazado` con «Exporta el video con inicio rápido (faststart)». |
| Cambiar `src` al renovar provoca un corte breve                      | Renovar a T−60 s en una pausa natural si la hay; conservar `currentTime` y `paused`; prueba e2e mide < 1 s.                          |
| Cuota diaria de Groq agotada con muchos videos                       | Trabajos postergados sin perder intentos; estado visible; reintento manual.                                                          |
| `ffmpeg-static` sube el tamaño de la imagen de ai-assistant (~75 MB) | Aceptado; sigue en una sola imagen; verificación del build en secuencia.                                                             |
| CORS mal configurado bloquea la subida o el `<track>`                | Pruebas de Terraform del CORS y e2e de sistema con origen real en local.                                                             |
| Rotación de la llave invalida URLs vigentes                          | Dos llaves en el _key group_ durante 15 min.                                                                                         |
| Contraseña/llave filtrada en logs                                    | Redacción del logger compartido + búsqueda automática de patrones en CI (SC-007).                                                    |

## Complexity Tracking

| Complejidad                                    | Por qué hace falta                                                | Alternativa más simple descartada                       |
| ---------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------- |
| Multipart con reanudación                      | Archivos de hasta 2 GB en conexiones domésticas (FR-003)          | Un solo PUT: falla y reinicia desde cero con cortes.    |
| `mediainfo.js` (WASM) en catalog               | Validar tipo/duración reales sin confiar en el navegador (FR-004) | `ffprobe` (binario grande en otra imagen) o no validar. |
| `ffmpeg-static` en ai-assistant                | Tope de 25 MB de Groq: hay que extraer y partir el audio (FR-015) | Enviar el video: excede el tope.                        |
| Orden `llave-video`                            | Que la llave privada no quede en el estado de Terraform (FR-012)  | `tls_private_key` (queda en el estado).                 |
| Consumidor de `catalog:events` en ai-assistant | Transcribir fuera de la petición y sin perder avisos (FR-014)     | HTTP directo (se pierde si ai está caído).              |

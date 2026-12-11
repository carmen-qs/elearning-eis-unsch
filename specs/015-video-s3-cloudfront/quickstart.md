# Quickstart: validar el video propio (spec 015)

Detalle de API y eventos: [contracts/](contracts/). Datos: [data-model.md](data-model.md).

## 0. Requisitos (sin costo)

- Docker dentro de WSL (lo enciende la estudiante). Builds **de uno en uno**.
- `.env` con los marcadores nuevos de [data-model.md §5](data-model.md) para local (`S3_*` de MinIO,
  `VIDEO_STORAGE=s3`, `VIDEO_SIGNER=s3`, `CAPTIONS_PROVIDER=storage`, `TRANSCRIBER=fake` o `groq`).

## 1. Pruebas automáticas (local)

```bash
pnpm --filter @eis/catalog test            # subida, partes, validación, estados (falsos)
pnpm --filter @eis/progress test           # firmadores CloudFront/S3, acceso dueña/Dirección, marcado manual
pnpm --filter @eis/ai-assistant test       # VTT con desfases, cuota, reintentos, consumidor de eventos
pnpm infra:up                              # incluye minio y minio-init
pnpm -r --if-present run test:integration  # MinIO real: multipart, ListParts, mediainfo, firma vencida → 403, ffmpeg
pnpm --filter @eis/web e2e                 # UI de subida y reproductor (gateway falso, axe en ambos modos)
infra/aws/scripts/elearning.sh validar     # terraform fmt/validate/test + shellcheck
```

Esperado: todo en verde.

## 2. Sistema completo en local (MinIO, transcriptor falso)

```bash
pnpm infra:apps:up
pnpm --filter @eis/web exec playwright test e2e/sistema/video.spec.ts
```

Esperado: la docente sube un MP4 de 20 s generado en la prueba → «procesando» → «listo» → el alumno lo ve (URL de
MinIO firmada de 15 min) → subtítulos «listo» → el asistente responde con una cita `▶ 00:0x` → un GET sin firma a
`http://localhost:9000/eis-videos/videos/{id}/video` devuelve 403.

## 3. Transcripción real (Groq, opcional en local)

Con `TRANSCRIBER=groq` y la llave en `.env`: subir un video con voz de 1–2 min; en pocos minutos, subtítulos en el
reproductor y citas a ±5 s. El registro muestra los segundos de cuota reservados (nunca la llave).

## 4. Nube (con la aprobación de costo de 013)

```bash
infra/aws/scripts/elearning.sh costo normal     # incluye «Video (S3 + CloudFront)»
infra/aws/scripts/elearning.sh plan             # recursos de video.tf, sin cambios destructivos
infra/aws/scripts/elearning.sh crear            # 💲 llama a llave-video si falta
```

Verificación: `curl -sI https://elearning-demo-videos-….s3.amazonaws.com/videos/x/video` → 403;
`curl -sI` de la URL de CloudFront sin firma → 403; con la URL de `playback` → 200/206; tras 15 min → 403.
`destruir` borra bucket, distribución y parámetros de la llave.

# Research: Video propio en S3 + CloudFront (spec 015)

Fecha: 2026-12-09. Cada decisión: **Decisión**, **Por qué**, **Alternativas**.

## R1. Proveedor de video y puertos

- **Decisión**: S3 privado + CloudFront con Origin Access Control (OAC) en la nube; MinIO en local. Se mantienen los
  puertos existentes y se agregan adaptadores:
  - `progress` → puerto `VideoSigner` (ya existe): adaptadores `CloudFrontSigner` (nube), `S3PresignSigner` (local,
    MinIO), `CloudflareSigner` (opcional, sin cambios) y `FakeSigner` (pruebas). Se elige con `VIDEO_SIGNER`.
  - `catalog` → puerto nuevo `VideoStorage` (permisos de subida, partes, completar, abortar, leer por rangos, borrar):
    adaptador `S3VideoStorage` (sirve para S3 y MinIO, cambia solo el endpoint) y `FakeVideoStorage`.
  - `ai-assistant` → puerto `CaptionsClient` (ya existe) con adaptador nuevo `StorageCaptionsClient` (lee el `.vtt`
    del bucket); puertos nuevos `Transcriber` (`GroqWhisperTranscriber`, `FakeTranscriber`), `AudioExtractor`
    (`FfmpegAudioExtractor`) y `CaptionsStore` (escribe el `.vtt`).
- **Por qué**: lo pidió la estudiante (costo cero en el nivel gratuito, sin cuenta de Stream) y la constitución II
  exige puertos con adaptador real y falso. S3 y MinIO hablan la misma API, así que un solo adaptador cubre ambos.
- **Alternativas**: seguir con Cloudflare Stream (descartado: requiere suscripción y credenciales); servir el video
  desde los servicios (descartado: rompe «sin estado» y gasta cómputo en transferir bytes).

## R2. Identidad y ubicación de los archivos

- **Decisión**: cada archivo subido tiene un `videoId` = UUID v4 sin guiones (32 caracteres hex). Encaja en el
  patrón actual de `stream_video_uid` (`^[A-Za-z0-9]{8,64}$`), así que la columna se reutiliza como «video vigente»
  sin cambiar contratos internos (`outline`, `byVideo`). Claves: `videos/{videoId}/video` (sin extensión; el
  `Content-Type` se fija al subir y viaja firmado) y `videos/{videoId}/captions.es.vtt`.
- **Por qué**: el firmador solo recibe el id (no necesita consultar nada); prefijo único por video para permisos IAM
  y borrado; un reemplazo nunca pisa el archivo vigente.
- **Alternativas**: clave por `courseId/lessonId` (descartado: el reemplazo pisaría el archivo que ven los alumnos).

## R3. Protocolo de subida directa

- **Decisión**: `≤ 100 MB` → un `PUT` con URL prefirmada (SigV4, 1 h, `Content-Type` y `Content-Length` firmados).
  `> 100 MB` → multipart: partes de `max(10 MB, ceil(tamaño / 1 000))`, URLs de partes pedidas a la plataforma en
  lotes de hasta 20 (vigencia 1 h), el navegador sube 3 partes en paralelo y guarda los `ETag`; reanudar = la
  plataforma consulta `ListParts` y devuelve solo las faltantes; completar = la plataforma llama a
  `CompleteMultipartUpload`. CORS del bucket expone `ETag`. Regla de ciclo de vida: abortar multipart incompletas a
  1 día; un trabajo del catálogo borra los objetos de subidas simples no completadas a las 24 h.
- **Por qué**: el contenido nunca pasa por los servicios (FR-002); los permisos son por clase y por tamaño; partes de
  10 MB caben en conexiones lentas y reintentan barato.
- **Alternativas**: subida por el gateway (descartado: memoria y ancho de banda de las tareas); POST con política
  (descartado: no sirve para multipart).

## R4. Validación del archivo en el servidor (sin ffmpeg en catalog)

- **Decisión**: el catálogo valida tipo real, códecs y duración con `mediainfo.js` (WebAssembly, sin binarios),
  leyendo el archivo **por rangos** desde el almacenamiento (solo cabeceras y el índice `moov`/`Cues`, pocos MB).
  Se ejecuta en un trabajo en segundo plano del catálogo (`procesando` → `listo` | `rechazado`) con _lease_ en la
  base (`FOR UPDATE SKIP LOCKED` solo para reclamar). Aceptado: MP4 con H.264 + AAC, WebM con VP9/AV1 + Opus/Vorbis;
  ≤ 2 GB; ≤ 3 600 s (+2 s de tolerancia). Al quedar `listo` se actualiza la duración real de la clase.
- **Por qué**: el navegador puede mentir sobre tipo y duración (FR-004); `mediainfo.js` evita meter ffmpeg en catalog
  y no descarga el archivo entero.
- **Alternativas**: `ffprobe` (binario de ~60 MB en otra imagen más); confiar en el navegador (inseguro).

## R5. Reproducción firmada y renovación

- **Decisión**: URL firmada de CloudFront con política _canned_ por objeto, vigencia 900 s (`PLAYBACK_TTL_SECONDS`),
  firmada en `progress` con la llave privada (RSA 2048) y el `KeyPairId` del _key group_. La respuesta de
  `playback` agrega `captionsUrl` (misma firma, para `captions.es.vtt`). En local, `S3PresignSigner` emite GET
  prefirmados de MinIO de 900 s contra el endpoint público (`localhost:9000`). El reproductor pide una URL nueva a
  los `expiresAt − 60 s`, cambia `src` conservando `currentTime` y si estaba pausado, y agrega `<track>` con
  `crossorigin="anonymous"`; si el `.vtt` no existe aún (403/404), no muestra subtítulos.
- **Por qué**: las firmas son locales (sin red); 15 min limita el reparto de enlaces; las peticiones por rangos de
  CloudFront permiten saltar a cualquier minuto (FR-011).
- **Alternativas**: _signed cookies_ (descartado: requieren un subdominio propio en la zona compartida, prohibido por
  013); URL de 1 h como hoy (descartado: la estudiante pidió corta duración).

## R6. Llave privada de firma fuera del repositorio y del estado de Terraform

- **Decisión**: orden nueva `elearning.sh llave-video` (la llama `crear` si falta): genera el par RSA con `openssl`
  en un directorio temporal privado (`umask 077`), sube la **privada** a SSM SecureString
  (`/elearning-demo/secretos/CLOUDFRONT_PRIVATE_KEY`) vía `file://` y la **pública** a SSM String; borra los
  temporales. Terraform lee la pública con `data "aws_ssm_parameter"` para `aws_cloudfront_public_key`; ECS inyecta la
  privada a `progress` como secreto. Solo se muestra «prefijo y longitud». Rotación: `llave-video --rotar` crea un
  segundo `public_key` en el _key group_, cambia `progress` y retira la anterior tras 15 min.
- **Por qué**: con `tls_private_key` la privada quedaría en el estado de Terraform; la estudiante pidió que solo
  viva en SSM (FR-012).
- **Alternativas**: `tls_private_key` (descartado por el estado); _ephemeral resources_ (no se pueden usar en
  `aws_cloudfront_public_key.encoded_key`).

## R7. Transcripción con Whisper en Groq

- **Decisión**: modelo `whisper-large-v3-turbo`, `language=es`, `response_format=verbose_json` (segmentos con
  `start`/`end`). El audio se extrae con `ffmpeg-static` desde una URL prefirmada del bucket: mono, 16 kHz, Opus
  24 kbps, en partes de 600 s (≈ 1,8 MB, muy por debajo del tope de 25 MB). A cada segmento se le suma el desfase de
  su parte para que los minutos sean absolutos; se arma el WebVTT y se guarda en `videos/{videoId}/captions.es.vtt`.
- **Límites del plan gratuito** (verificados 2026-12-09 en fuentes de terceros que citan la página de límites de
  Groq; confirmar en la consola): 20 solicitudes/min, 2 000/día, **7 200 s de audio/hora**, **28 800 s/día**, mínimo
  10 s por solicitud, archivos ≤ 25 MB. Guardia en Redis: contadores por hora y por día (UTC) que se reservan antes
  de cada llamada; si no alcanza, el trabajo se pospone sin consumir intento; un 429 respeta `retry-after`.
- **Concurrencia**: un candado en Redis (`ai:transcripcion:candado`, renovado) → una transcripción a la vez en todo
  el sistema (FR-019).
- **Reintentos**: 1 min, 5 min, 15 min, 1 h, 4 h, 12 h (6 intentos ≈ 17 h 21 min, dentro de 24 h); luego `fallido`;
  «Reintentar subtítulos» reinicia el contador.
- **Por qué**: la cuenta de Groq ya existe (spec 012, `LLM_API_KEY`); 8 h de audio por día alcanza para la demo.
- **Alternativas**: Whisper local en la tarea (descartado: CPU y RAM en Fargate); AWS Transcribe (de pago tras 60
  min/mes del nivel gratuito de 12 meses).

## R8. Orquestación por eventos (outbox)

- **Decisión**: al quedar `listo`, el catálogo escribe en su outbox `lesson.video.ready`
  `{lessonId, courseId, videoId, durationSeconds, replacedVideoId}` → `catalog:events`. `ai-assistant` agrega un
  consumidor de `catalog:events` (grupo `ai-assistant`) que hace _upsert_ de `ai.lesson_captions` (un registro por
  clase con el video vigente) y la tarea periódica de transcripción lo procesa. Al terminar, `IngestTranscript`
  ingiere con `StorageCaptionsClient` llamando a `execute({lessonId, courseId, videoUid})` (también para cursos en
  borrador). `lesson.video.removed` `{lessonId, courseId}` borra fragmentos y subtítulos de la clase.
- **Por qué**: reutiliza el patrón outbox → Redis Streams de las specs 003/004; la transcripción no bloquea a nadie.
- **Alternativas**: llamada HTTP directa catalog → ai (descartado: se pierde si ai está caído).

## R9. Estado de los subtítulos para la docente

- **Decisión**: `ai-assistant` es dueño del estado y lo expone: `GET /ai/teacher/courses/{courseId}/captions` y
  `POST /ai/teacher/courses/{courseId}/lessons/{lessonId}/captions/retry` (dueña o Dirección, verificado con
  `CourseOwners` ya existente). El panel combina este estado con el del video (catálogo).
- **Alternativas**: devolver el estado al catálogo por evento (más saltos, sin beneficio).

## R10. Clases sin video

- **Decisión**: migración del catálogo que pone `stream_video_uid = NULL` en clases con `^demo[A-Za-z0-9]*x$` e
  inserta en el outbox un `lesson.video.removed` por clase (así el asistente borra sus fragmentos de prueba). Nuevo
  endpoint `POST /progress/courses/{courseId}/lessons/{lessonId}/complete` permitido solo si la clase no tiene video
  (marcado manual, FR-027). El panel avisa al enviar con clases sin video (FR-028) y la revisión de la Dirección
  muestra el número. `.local-evidencias/seed-demo.mjs` deja de asignar identificadores.
- **Alternativas**: despublicar los cursos demo (pierde compras y certificados de las evidencias).

## R11. Local con MinIO

- **Decisión**: servicio `minio` (imagen fijada por versión) y `minio-init` (cliente `mc`) en `docker-compose.yml`:
  bucket `eis-videos` privado, regla de abortar multipart a 1 día, CORS por `MINIO_API_CORS_ALLOW_ORIGIN`
  (`http://localhost:3000,http://localhost:8080`). Los servicios usan `S3_ENDPOINT=http://minio:9000` para operar y
  `S3_PUBLIC_ENDPOINT=http://localhost:9000` para prefirmar lo que abre el navegador (la firma incluye el host).
  Credenciales locales de MinIO solo en `.env` (marcadores en `.env.example`).
- **Por qué**: «igual de real» sin AWS (FR-021); el mismo adaptador S3.

## R12. Infraestructura (Terraform, spec 013)

- **Decisión**: `video.tf` con `aws_s3_bucket` (`force_destroy = true` para que `destruir` borre videos), bloqueo de
  acceso público, cifrado SSE-S3, propietario del bucket forzado, ciclo de vida (abortar multipart 1 día), CORS
  (`PUT`, `GET`, `HEAD` desde `https://elearning.kawsayyuyay.site`, expone `ETag`); `aws_cloudfront_origin_access_control`;
  política del bucket que solo permite `s3:GetObject` al servicio CloudFront con `AWS:SourceArn` de la distribución;
  `aws_cloudfront_public_key` + `aws_cloudfront_key_group`; `aws_cloudfront_response_headers_policy` (CORS de lectura
  para `<track>`); distribución `PriceClass_100`, dominio `*.cloudfront.net` (sin alias en la zona compartida),
  `trusted_key_groups`, política de caché administrada _CachingOptimized_. IAM mínimo: rol de tarea de `catalog`
  con `PutObject`, `GetObject`, `DeleteObject`, `AbortMultipartUpload`, `ListMultipartUploadParts` sobre
  `videos/*`; `ai-assistant` con `GetObject` sobre `videos/*` y `PutObject`/`DeleteObject` sobre
  `videos/*/captions.es.vtt`; `progress` sin permisos S3 (firma localmente). Se quitan de `locals.tf` los secretos de
  Stream (FR-025) y se agrega `CLOUDFRONT_PRIVATE_KEY` (origen `llave-video`, no `.env`). Etiquetas por `default_tags`.
- **Costo** (us-east-1): S3 Standard ≈ US$ 0,023/GB-mes → 20 GB ≈ US$ 0,46/mes (≈ US$ 0,015/día, también apagado);
  peticiones S3 céntimos; CloudFront dentro del nivel gratuito permanente (1 TB y 10 M peticiones/mes) → US$ 0;
  S3 → Fargate en la misma región sin costo de transferencia. Se agrega la línea «Video (S3 + CloudFront)» a
  `costo.py` y `servicios.json`.

## R13. Pruebas

- **Decisión**: unitarias (casos de uso con adaptadores falsos: permisos de subida, cálculo de partes, validación,
  máquina de estados, armado del VTT con desfases, guardia de cuota, reintentos); integración con MinIO real
  (contenedor en CI como en las pruebas de integración existentes): subida multipart, `ListParts`, sondeo con
  `mediainfo.js`, firma S3 vencida → 403, extracción de audio con `ffmpeg-static` sobre un video de prueba generado
  en el test; e2e de UI (Playwright con el gateway falso) para el componente de subida, estados y renovación; e2e de
  sistema `e2e/sistema/video.spec.ts` contra la pila local (MinIO, transcriptor falso determinista, LLM falso):
  subir → procesar → reproducir → preguntar al asistente.
- **Video de prueba**: se genera en la prueba con `ffmpeg-static` (`testsrc` + tono, 20 s, H.264 + AAC), sin binarios
  en el repositorio.

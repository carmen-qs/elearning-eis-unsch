# progress

Reproducción de clases con URL firmada y progreso del estudiante. Diseño en
[`specs/004-reproduccion-progreso/`](../../specs/004-reproduccion-progreso/) y contrato en
[`openapi.yaml`](openapi.yaml). Servicio sin estado: PostgreSQL (esquema `progress`, por PgBouncer) y Redis.

## Cómo funciona (ADR-018)

- **Latido** (`POST /progress/heartbeat`, cada 15 s): comprueba acceso y temario en Redis y escribe la
  posición en un hash de Redis. No toca PostgreSQL. Un latido de la misma clase dentro de 5 s se acepta
  sin efecto, salvo el que completa la clase (≥ 90 %).
- **Volcado** (cada `FLUSH_INTERVAL_MS`, 30 s): un UPSERT por lote a `lesson_progress`, filas en
  `progress_events` (particionada por mes; las particiones futuras se crean solas) y, si el avance llega al
  mínimo del curso, `course.completed` una sola vez (fila única + outbox). Cada entrada se confirma en Redis
  solo si no recibió otro latido mientras tanto.
- **Reproducción** (`POST /playback/courses/{courseId}/lessons/{lessonId}`): solo inscritos con acceso
  vigente; devuelve una URL firmada de 1 h y la posición de retoma. El navegador nunca recibe el UID suelto, solo la URL firmada (con `requireSignedURLs` el UID no sirve sin token).
- **Inscripciones**: proyección propia alimentada por `purchase:events` (grupo `progress`).
- **Temario**: API interna del catálogo (`GET /internal/courses/{id}/outline`, `INTERNAL_API_TOKEN`).
- **Spec 017**: el docente dueño y la Dirección reproducen el temario del borrador (`include=draft`, sin caché larga),
  así revisan un video nuevo antes de aprobarlo; los alumnos siempre reciben lo publicado. Después de confirmar la
  inscripción, un alumno conserva el acceso a un curso retirado o en «Próximamente» (`include=unpublished`) en el
  latido, la reproducción, el avance y el volcado.

## Firmante de video (puerto `VideoSigner`)

- `VIDEO_SIGNER=s3` (pila local, spec 015): URL prefirmada de MinIO/S3 de 15 min para el video y sus subtítulos
  (`S3_*`; `S3_PUBLIC_ENDPOINT` es el host que ve el navegador). Sin firma, MinIO responde 403.
- `VIDEO_SIGNER=cloudfront` (nube): URL firmada de CloudFront (política predefinida); la llave privada se lee de SSM.
- `VIDEO_SIGNER=fake` (predeterminado): URLs de prueba. En producción exige `ALLOW_FAKE_VIDEO=true`.
- `VIDEO_SIGNER=cloudflare`: JWT RS256 de Cloudflare Stream firmado en local con
  `CLOUDFLARE_STREAM_CUSTOMER_CODE`, `CLOUDFLARE_STREAM_KEY_ID` y `CLOUDFLARE_STREAM_PRIVATE_KEY`
  (en tu `.env` local; nunca en el repositorio). El docente asigna el UID de cada clase con
  `PUT /teacher/courses/{courseId}/lessons/{lessonId}/video` del catálogo.

## Pruebas

```bash
pnpm --filter @eis/progress test              # unitarias (domain y application ≥ 70 %)
pnpm --filter @eis/progress test:coverage
pnpm --filter @eis/progress test:integration  # Testcontainers: PostgreSQL y Redis reales
```

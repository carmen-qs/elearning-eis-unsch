# certificate

Emisión automática de certificados en PDF (código único y QR) y verificación pública por código. Diseño en
[`specs/005-certificados/`](../../specs/005-certificados/) y contrato en [`openapi.yaml`](openapi.yaml).
Servicio sin estado: PostgreSQL (esquema `certificate`, por PgBouncer) y Redis.

## Cómo funciona

1. `progress` publica `course.completed` en `progress:events`. Este servicio lo consume con el grupo
   `certificate` (`XREADGROUP`, `XACK` solo tras emitir, `XAUTOCLAIM` para reintentos).
2. Obtiene el nombre de la cuenta (`auth`, `GET /internal/users/{id}/profile`) y el título y docente del curso
   publicado (`catalog`, `GET /internal/courses/{id}/outline`), ambos con `INTERNAL_API_TOKEN`.
3. Genera el código (`EIS-XXXX-XXXX-XXXX`, 60 bits), el hash SHA-256 de los datos y el PDF (pdf-lib + qrcode),
   lo guarda y, en una transacción, inserta el certificado (único por estudiante y curso) y el evento
   `certificate.issued` en el outbox.
4. `GET /certificates/verify/{code}` (pública) recalcula el hash: si los datos guardados cambiaron, `valid=false`.
   `GET /certificates/me` y `GET /certificates/{code}/pdf` son solo para el dueño.

El PDF vive en PostgreSQL (`PDF_STORAGE=database`). `PDF_STORAGE=disk` es solo para desarrollo y se rechaza en
producción salvo `ALLOW_DISK_PDF=true`.

## Pruebas

```bash
pnpm --filter @eis/certificate test              # unitarias (domain y application ≥ 70 %)
pnpm --filter @eis/certificate test:coverage
pnpm --filter @eis/certificate test:integration  # Testcontainers: PostgreSQL y Redis reales
```

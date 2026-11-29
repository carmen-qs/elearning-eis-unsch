# Progreso autónomo

## Estado actual

- **Spec en curso**: 004-reproduccion-progreso (rama `004-reproduccion-progreso`). Todas las tareas
  hechas; falta la PR y su CI.
- **Pruebas**: progress unit 22/22 (cobertura 97 %), integración 19/19 (también con `TEST_PGBOUNCER=1`);
  catalog integración 195/195 (un test de outbox por arriendo es sensible al tiempo bajo carga: pasa aislado).
- **Siguiente paso**: PR de 004, esperar CI, fusionar y seguir con la spec 005 (certificados).

## Completado

- 001 Autenticación (PR #1), 002 Catálogo (PR #2), documentos de la hoja de ruta (PR #4), 003 Compra e inscripción (PR #5).

## Pendientes (requieren decisión o credencial del usuario)

- **Culqi real**: `CulqiGateway` está implementado y probado contra un servidor HTTP simulado, pero
  hay que verificar con llaves de integración reales (a) el filtro por referencia de `lookup`
  (`GET /charges?reference=`) y (b) cómo autentica Culqi sus avisos (hoy HMAC-SHA256 en
  `X-Signature` con `PAYMENT_WEBHOOK_SECRET`). Mientras tanto el reconciliador cubre cualquier
  falla del webhook.

## Infraestructura local

- `.env` local con claves JWT de desarrollo y contraseña de Postgres alineada con el volumen
  existente (`eis_dev_password`). `pnpm infra:up`: postgres, pgbouncer, redis y nginx arriba.
- Migración de `purchase` aplicada en la base local y servicio probado por PgBouncer (`/health` 200).

## Spec 004 (progress)

- Catálogo ganó: columna `lessons.stream_video_uid`, `PUT /teacher/courses/{id}/lessons/{id}/video` y el
  endpoint interno `GET /internal/courses/{id}/outline` (token `INTERNAL_API_TOKEN`; nginx lo bloquea).
- DA-001 a DA-008 en `specs/004-reproduccion-progreso/spec.md`; ADR-018 (latidos en Redis, volcado por lotes).
- Pendiente con credenciales reales: probar `CloudflareStreamSigner` contra un video real de Cloudflare Stream
  (el firmante genera el JWT RS256 documentado y se verifica en pruebas con una llave RSA de prueba).
- Revisión de seguridad/arquitectura: sin CRITICAL/HIGH. Notas: el token firmado contiene el UID (inherente a
  Cloudflare); el acceso se evalúa contra la hora actual en cada latido, por lo que el cierre gratuito es inmediato.

## Decisiones autónomas (spec 003)

DA-001 a DA-011 en `specs/003-compra-inscripcion/spec.md` y DA-P1 a DA-P10 en `plan.md`/`research.md`.
Las más relevantes: sin reembolsos; un cupón por compra; acceso de pago permanente; las inscripciones
gratuitas no se reabren; compra por `courseSlug`; el catálogo se alimenta por el stream
`purchase:events`; la pasarela falsa solo para desarrollo y pruebas.

## Revisión independiente de seguridad y arquitectura (spec 003)

Hallazgos y resolución:

- MEDIUM — la cotización permitía adivinar códigos de cupón sin límite → límite de tasa por usuario
  (`purchase:rl:{uid}:quote`) con prueba unitaria e integración. Corregido.
- HIGH (hallado durante las pruebas) — carrera de doble cobro con claves distintas entre la comprobación
  de inscripción y la inserción del pago → candado de asesoría por (usuario, curso) tomado también al
  confirmar el pago. Corregido, con prueba de 10 compras paralelas.
- Sin hallazgos CRITICAL. Verificado: precio solo del catálogo, token de pago nunca persistido ni
  registrado, SQL siempre parametrizado, webhook autenticado y re-consultado, dominio sin dependencias.

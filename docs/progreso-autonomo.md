# Progreso autónomo

## Estado actual

- **Spec en curso**: 010-web-docente-direccion (rama `010-web-docente-direccion`). Implementada; falta la PR y su CI.
- **Pruebas**: web unitarias 45/45; E2E Playwright 67 pasan y 1 se omite a propósito, con axe WCAG 2.1 A/AA sin
  violaciones, incluidos docente (crear, enviar a revisión, estadísticas) y Dirección (revisión con autorizar/rechazar,
  categorías, cupones, métricas, reseñas, seguridad y cambio de rol) en escritorio y 360 px.
- **Siguiente paso**: PR de 010 y fusión; luego entregar la lista final de pendientes (credenciales reales de Culqi,
  Cloudflare Stream, LLM y SMTP; E2E con servicios reales; CSP; specs 011 y 012 fuera de alcance).

## Completado

- 001 Autenticación (PR #1), 002 Catálogo (PR #2), documentos de la hoja de ruta (PR #4), 003 Compra e inscripción (PR #5), 004 Reproducción y progreso (PR #6), 005 Certificados (PR #7), 006 Asistente IA (PR #8), 007 Notificaciones (PR #9), 008 Web pública y cuenta (PR #10).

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

## Spec 009 (web del estudiante)

- DA-001 a DA-010 en `specs/009-web-estudiante/spec.md`. Reproductor propio `<video>` + `hls.js` (control de
  `currentTime` para retomar, latidos de 15 s y citas del asistente); `authedApi` renueva el token y trata
  `SESSION_EVICTED`; el checkout usa una máquina de estados pura que conserva la clave de idempotencia.
- El E2E sigue siendo hermético (gateway simulado ampliado). **Pendiente de infraestructura**: una corrida con todos
  los servicios reales (compose con pgvector, Mailpit, auth, catalog, purchase, progress, certificate, ai-assistant) y
  un video real de Cloudflare Stream; Culqi.js con llaves de integración (`NEXT_PUBLIC_CULQI_PUBLIC_KEY`); el modo
  `culqi` del checkout aún no está implementado (solo tarjetas de prueba).
- Revisión de seguridad/arquitectura: sin CRITICAL/HIGH. Corregido (MEDIUM): el asistente se abría por defecto como
  hoja sobre el video en móvil (ahora solo se abre tras medir la pantalla); el nombre accesible del botón de descarga
  empieza por su texto visible (WCAG 2.5.3). Sin datos de tarjeta en la interfaz (solo tokens de prueba) ni tokens en
  el almacenamiento del navegador.

## Spec 008 (web pública y cuenta)

- DA-001 a DA-009 en `specs/008-web-publica-cuenta/spec.md`. Sin librerías de UI ni de formularios; sesión solo en
  memoria (refresco por cookie HttpOnly); filtros del catálogo con un formulario GET; datos cacheados 60 s.
- El E2E es hermético (gateway simulado `apps/web/e2e/fake-gateway.mjs`); los 6 flujos con el sistema completo son de
  la spec 009. Nuevo job `web` en el CI (Playwright + Chromium).
- Revisión de seguridad/arquitectura: sin CRITICAL/HIGH. Corregidos (MEDIUM): un `%` mal formado en la URL daba 500
  (ahora `src/proxy.ts` responde 400); `next` solo admite rutas internas. Pendiente (LOW): `Content-Security-Policy`
  (requiere nonces de Next); hoy no se usa `dangerouslySetInnerHTML` y React escapa todo.
- Hallazgo de arquitectura: un `loading.tsx` de segmento hacía que un curso inexistente respondiera 200 en lugar de 404;
  se sustituyó por `<Suspense>` dentro de las páginas.

## Spec 007 (notification-worker)

- DA-001 a DA-010 en `specs/007-notificaciones/spec.md`. Auth ganó `GET /internal/users/{id}/contact` (único endpoint
  que devuelve el correo; token de servicio; nginx lo bloquea). Catálogo ahora publica `course.rejected` y
  `course.change_approved` (ver `specs/002-catalogo-cursos/contracts/redis-and-events.md`).
- El compose incluye **Mailpit** (SMTP `localhost:1025`, bandeja `http://localhost:8025`). Las pruebas de integración
  usan un Mailpit real por Testcontainers.
- Revisión de seguridad/arquitectura: sin CRITICAL/HIGH. Corregidos (MEDIUM): el asunto se limpia de saltos de línea
  (sin inyección de cabeceras) y el slug y el código se codifican en los enlaces. La cola de fallidos y los logs no
  llevan correos ni enlaces con token.
- Pendiente con credenciales reales: probar el SMTP de un proveedor (`SMTP_*`, `MAIL_FROM`).

## Spec 006 (ai-assistant)

- DA-001 a DA-011 en `specs/006-asistente-ia/spec.md`; ADR-019. Catálogo ganó `GET /internal/lessons/by-video/{uid}`.
- Decisión medida: con el modelo E5 real las similitudes son ≈ 0.73 (sin relación) y ≈ 0.89 (relacionado), por eso el
  umbral por defecto es 0.80 con embeddings locales (0.30 con el falso); se puede fijar con `MIN_SIMILARITY`.
- La imagen de ai-assistant usa `node:22-slim` (glibc) porque `onnxruntime-node` no corre en Alpine;
  `pnpm-workspace.yaml` desactiva los scripts de build de `onnxruntime-node` y `sharp` (los binarios CPU vienen incluidos).
- Pendiente con credenciales reales: probar `OpenAiCompatibleProvider` con un proveedor real (`LLM_BASE_URL`,
  `LLM_MODEL`, `LLM_API_KEY`) y `CloudflareCaptionsClient` / webhook firmado con una cuenta de Stream. Probados contra
  servidores HTTP simulados con el formato documentado.
- Revisión de seguridad/arquitectura: sin CRITICAL/HIGH. Corregido (MEDIUM): las etiquetas delimitadoras del prompt
  se neutralizan en la transcripción y la pregunta; la llamada al LLM se aborta si el cliente se desconecta.
  Riesgo aceptado: la inyección de prompt solo puede producir una respuesta inapropiada (el asistente no tiene
  herramientas ni acciones).

## Spec 005 (certificate)

- Auth ganó `GET /internal/users/{id}/profile` (solo `id` y `name`, `INTERNAL_API_TOKEN`; nginx lo bloquea);
  el temario interno del catálogo incluye ahora `title` y `teacherName`.
- DA-001 a DA-008 en `specs/005-certificados/spec.md`. El PDF vive en PostgreSQL (sin estado); el disco solo en
  desarrollo. Código `EIS-XXXX-XXXX-XXXX` (60 bits) y hash SHA-256 verificable.
- Revisión de seguridad/arquitectura: sin CRITICAL/HIGH. Corregido (MEDIUM): los ids del evento se validan como
  UUID antes de usarse en rutas de las API internas. Riesgo aceptado: quien escriba en el stream `progress:events`
  podría provocar emisiones; Redis es de red privada (solo servicios).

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

## Revisión de seguridad y arquitectura — spec 010

- Sin CRITICAL/HIGH. La web no decide permisos: `RequireRole` solo oculta pantallas y el backend responde 403 por rol.
- Sin `dangerouslySetInnerHTML`; el texto de docentes y estudiantes se pinta como texto. Las estadísticas son agregadas.
- Las acciones destructivas de la Dirección piden confirmación o motivo (≥5 caracteres para rechazar, obligatorio al ocultar una reseña).
- Decisión autónoma: la lista de cupones es una lista de tarjetas (no tabla) para que las acciones sean alcanzables a 360 px.

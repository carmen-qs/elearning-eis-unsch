# Hoja de ruta de especificaciones (ejecución autónoma)

Fuente de verdad del producto: `docs/propuesta-v2.md` (capítulos I a III).
Reglas del proyecto: `AGENTS.md` y `.specify/memory/constitution.md`.
Registro de avance: `docs/progreso-autonomo.md` (se actualiza al cerrar cada fase).

Estado al crear este archivo:

- 001 Autenticación: terminado y fusionado en `main` (PR #1).
- 002 Catálogo: fases 1 a 5 hechas (78 de 98 tareas); faltan Fase 6 (US4 reseñas) y Fase 7 (pulido y k6).

## Orden de trabajo

Cada spec se hace en su rama `NNN-nombre` creada desde `main` actualizado, con el ciclo completo de Spec Kit.
Las decisiones de producto salen de la propuesta; las técnicas, de la sección 3.6 a 3.11 de la propuesta y de los ADR existentes.

### 003 Compra e inscripción (`services/purchase`) · RF-09 a RF-13

Qué: el estudiante con correo verificado compra un curso de pago (tarjeta o Yape) o se inscribe gratis en un curso gratuito dentro de su ventana de acceso. Un mismo intento nunca cobra dos veces. Tras confirmar el pago obtiene acceso inmediato. La Dirección crea cupones de descuento (porcentaje, vigencia, usos máximos). El estudiante ve su historial de compras. Al cerrar la ventana de un curso gratuito se pierde el acceso.

Técnico: puerto `PaymentGateway` con `CulqiAdapter` (modo integración, llaves de prueba por variables de entorno), `FakePaymentGateway` para pruebas y desarrollo; `Idempotency-Key` en Redis (SET NX 24 h) más índice único en `payments.idempotency_key`; webhook de confirmación verificado; esquema `purchase`; outbox y evento `enrollment.created` en Redis Streams; el catálogo reemplaza su `EnrollmentChecker` falso por una proyección alimentada por ese evento; precio y modalidad se leen del evento `course.published` o de la API pública del catálogo (nunca de la base de catalog).

### 004 Reproducción y progreso (`services/progress`) · RF-14, RF-15

Qué: solo los inscritos reproducen las clases; el sistema guarda el minuto y las clases completadas (90 % visto o más), retoma donde quedó y calcula el avance del curso. Debe soportar a miles de estudiantes viendo clases a la vez enviando su posición cada 15 s.

Técnico: URL firmada de Cloudflare Stream de 1 h detrás de un puerto `VideoSigner` (adaptador real por variables de entorno y falso en pruebas); `POST /progress/heartbeat` escribe en Redis; worker de volcado cada 30 s con UPSERT por lotes en `lesson_progress` y filas en `progress_events` particionada por mes (ADR-006 de la propuesta); evento `course.completed` al alcanzar el porcentaje mínimo del curso.

### 005 Certificados (`services/certificate`) · RF-18, RF-19

Qué: al recibir `course.completed` de un curso autorizado se emite automáticamente un certificado PDF con código único y QR; cualquiera lo verifica en una página pública por código; nunca dos certificados para el mismo estudiante y curso.

Técnico: consumidor de Redis Streams con grupo de consumidores; pdf-lib y QR; hash SHA-256 del contenido; índice único (user_id, course_id); almacenamiento del PDF detrás de un puerto (disco local en desarrollo); evento `certificate.issued`.

### 006 Asistente IA (`services/ai-assistant`) · RF-16, RF-17

Qué: en un panel lateral de la clase, el estudiante inscrito pregunta sobre esa clase; el asistente responde en español solo con lo dicho en la clase, cita el minuto [mm:ss] y lo dice si el tema no se trató. Máximo 20 mensajes por hora. Si el proveedor de IA falla, el resto de la clase sigue funcionando.

Técnico: sección 4 y 3.7.2 de la propuesta. Ingesta: subtítulos de Cloudflare Stream (puerto `CaptionsClient`), fragmentos de ~60 s, embeddings locales (`multilingual-e5-small` con Transformers.js), pgvector con índice HNSW. Consulta: SSE, top-5 por `lesson_id`, puerto `LlmProvider` con adaptador real configurable por variables de entorno y `FakeLlmProvider`, timeout 20 s, circuit breaker, caché de respuestas 24 h, límite en Redis.

### 007 Notificaciones (`services/notification-worker`) · RF-20

Qué: correos de verificación de cuenta, recuperación de contraseña, compra confirmada, cierre próximo de acceso gratuito (3 días antes), certificado emitido y decisión de la Dirección sobre un curso.

Técnico: consumidor de los streams de auth, purchase, certificate y catalog; puerto `EmailSender` con adaptador SMTP (Mailpit en docker-compose para desarrollo) y adaptador real configurable; plantillas en español; reintentos y cola de mensajes fallidos; job diario para avisos de cierre de ventana.

### 008 Web pública y cuenta (`apps/web`)

Qué: inicio, catálogo con búsqueda y filtros, detalle del curso, registro, verificación de correo, inicio y cierre de sesión, recuperación de contraseña, verificación pública de certificados.

Técnico: Next.js App Router, Tailwind, componentes accesibles (WCAG 2.1 AA), responsive desde 360 px, interfaz en español, ISR en catálogo y detalle, estados de carga, vacío y error, consumo de la API por el gateway; Playwright para los flujos E2E de esta parte.

### 009 Web del estudiante (`apps/web`)

Qué: checkout, "Mis cursos", reproductor de clases con progreso y el chat lateral del asistente IA (citas clicables que mueven el video), descarga de certificados, historial de compras.

Técnico: reproductor de Cloudflare Stream; SSE para el chat; panel colapsable en escritorio y hoja inferior en móvil; Playwright para los 6 flujos E2E de la sección 3.11.1 de la propuesta.

### 010 Web del docente y de la Dirección (`apps/web`) · RF-21 a RF-23

Qué: el docente gestiona sus cursos y ve el avance de sus estudiantes; la Dirección autoriza cursos y cambios, gestiona categorías y cupones, oculta reseñas, ve métricas (usuarios activos, inscripciones, cursos más vistos, preguntas frecuentes al asistente) y consulta eventos de seguridad y sesiones.

### 011 Pago real con Culqi (`services/purchase`, `apps/web`)

Qué: el estudiante paga con tarjeta o Yape mediante el Checkout Custom de Culqi en modo integración; un solo cargo por intento, 3DS cuando el banco lo pide, mensajes de rechazo claros y matrícula inmediata.

Técnico: adaptador de Culqi detrás de `PaymentGateway` (`PAYMENT_GATEWAY=culqi|fake`), idempotencia propia porque Culqi no la ofrece (Redis + índices únicos + token de un solo uso), webhook sin firma que se re-consulta contra la API de Culqi, ADR-020. Spec: `specs/011-pago-real-culqi/`.

### 012 Asistente IA con LLM real y embeddings reales (`services/ai-assistant`)

Qué: el chat lateral responde con un LLM real (Groq, API compatible con OpenAI) y embeddings locales reales (`multilingual-e5-small`): fiel a lo dicho en la clase con cita del minuto, honesto cuando el tema no se trató o es ajeno al curso, y sin romperse cuando el proveedor limita (429).

Técnico: modelo de embeddings registrado por clase para re-ingestar al cambiarlo, caché de respuestas ligada a los modelos, citas verificadas, simulador de LLM solo como perfil opcional de compose, volumen para la caché del modelo, ADR-021. Spec: `specs/012-asistente-llm-real/`.

## Fuera de la ejecución autónoma

- 013 Despliegue en AWS y Cloudflare: **en línea** en `https://elearning.kawsayyuyay.site` desde el 2026-12-11. Operación: `docs/runbook-despliegue.md`. Faltan verificaciones con la estudiante (SES de producción, webhook de Culqi, despliegue desde GitHub).
- 014 Rediseño de la interfaz web (`apps/web`): estilo moderno y vibrante con modo claro y oscuro, sistema de diseño compartido (tokens CSS + componentes) aplicado a todas las rutas, sin cambiar funcionalidad ni rutas. Se hace antes del primer despliegue real de 013 para no pagar AWS mientras tanto. Spec: `specs/014-rediseno-ui/`.
- 015 Video en S3 + CloudFront: reemplaza a Cloudflare Stream como proveedor de video en producción (el adaptador de
  Stream queda como opción). Subida directa desde el panel docente con URL prefirmada, bucket privado con Origin Access
  Control, reproducción con URLs firmadas de CloudFront de corta duración, subtítulos con Whisper (Groq) en segundo
  plano para el reproductor y el asistente, y MinIO en local. Depende de 013. Spec: `specs/015-video-s3-cloudfront/`.
- 016 Observabilidad y pruebas de carga a gran escala (k6 en la nube): depende de 013 y 015 (antes numerada 014 y 015). Versión ligera en `infra/aws/load/`: script listo, sin ejecutar en AWS.

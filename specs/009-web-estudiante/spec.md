# Feature Specification: Web del estudiante

**Feature Branch**: `009-web-estudiante`

**Created**: 2026-11-29

**Status**: Draft

**Input**: User description: "Web del estudiante (apps/web): checkout, 'Mis cursos', reproductor de clases con progreso y el chat lateral del asistente IA (citas clicables que mueven el video), descarga de certificados, historial de compras. Reproductor de Cloudflare Stream; SSE para el chat; panel colapsable en escritorio y hoja inferior en móvil; Playwright para los 6 flujos E2E de la sección 3.11.1 de la propuesta."

## Decisiones autónomas

- **DA-001 Reproductor HLS propio** (`<video>` + `hls.js`, nativo en Safari) con la URL firmada de 1 h que entrega `progress`: da control directo de `currentTime` (para retomar, para los latidos de 15 s y para que las citas del asistente muevan el video). El UID del video nunca llega al navegador por separado.
- **DA-002 Checkout con puerto de tokens de pago.** La interfaz pide el token a un `PaymentTokenProvider`: modo `test` (tarjetas de prueba con la pasarela falsa o de integración: `4111 1111 1111 1111` aprueba, `4000 0000 0000 0002` rechaza, `4000 0000 0000 0036` no responde) y modo `culqi` (Culqi.js con `NEXT_PUBLIC_CULQI_PUBLIC_KEY`, pendiente de probar con llaves reales). Los datos de tarjeta nunca se envían a nuestros servicios: solo el token.
- **DA-003 Idempotencia desde el cliente.** Cada intento de compra genera un `Idempotency-Key` (UUID) que se conserva mientras no haya un resultado final, de modo que un doble clic o un reintento tras un error de red reutiliza la misma clave; tras un rechazo se genera una nueva.
- **DA-004 Pago pendiente (202).** La interfaz consulta `GET /purchases/{id}` cada 3 s hasta 2 min y muestra "en proceso"; al confirmarse enlaza al curso.
- **DA-005 Latidos cada 15 s** solo mientras el video se reproduce, más uno al pausar y otro al terminar; la posición de retoma viene de la API de reproducción.
- **DA-006 Chat por SSE con `fetch`** (necesita la cabecera `Authorization`, que `EventSource` no permite). Las citas `[mm:ss]` del texto y las del evento final son botones que llaman a `seek`.
- **DA-007 Panel del asistente:** barra lateral colapsable en escritorio (`aria-expanded`) y hoja inferior en móvil (< 1024 px) con foco gestionado y cierre con Escape.
- **DA-008 Sesión renovada de forma transparente.** Las llamadas autenticadas reintentan una vez tras renovar el token con la cookie de refresco; si el servidor informa `SESSION_EVICTED` (tercer dispositivo) se cierra la sesión local y se explica el motivo en la página de ingreso.
- **DA-009 Descarga de certificados** con `fetch` autenticado → `Blob` → enlace temporal (el PDF solo lo descarga su dueño).
- **DA-010 E2E hermético** con el gateway simulado ampliado (compra, progreso, asistente, certificados y sesiones). Una prueba con todos los servicios en contenedores queda como pendiente de infraestructura (spec 012).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Comprar un curso o inscribirme gratis (Priority: P1) 🎯 MVP

Desde el detalle del curso llego al checkout (con sesión), veo el precio, aplico un cupón opcional y pago con tarjeta; al confirmarse obtengo acceso inmediato. Los cursos gratuitos se toman con un clic.

**Acceptance Scenarios**:

1. **Given** un curso de pago y sesión iniciada, **When** pago con la tarjeta de prueba que aprueba, **Then** veo "¡Compra confirmada!" con un enlace al curso.
2. **Given** un cupón válido, **When** lo aplico, **Then** veo el precio con descuento antes de pagar; uno inválido muestra el motivo en español.
3. **Given** un doble clic en "Pagar", **When** se envía dos veces, **Then** ambas peticiones llevan la misma clave y se cobra una sola vez.
4. **Given** un pago rechazado, **When** vuelvo a intentar, **Then** veo el motivo y puedo reintentar con otra tarjeta (clave nueva).
5. **Given** un pago pendiente (202), **When** la pasarela confirma, **Then** la pantalla pasa a "confirmado" sola.
6. **Given** que no inicié sesión, **When** abro el checkout, **Then** voy a ingresar y regreso al terminar.
7. **Given** un curso gratuito con ventana abierta, **When** pulso "Inscribirme gratis", **Then** quedo inscrito y veo la fecha de cierre.

### User Story 2 - Ver mis cursos, retomar clases y registrar progreso (Priority: P1)

"Mis cursos" lista mis inscripciones con su avance y vencimiento; el reproductor retoma donde me quedé, guarda mi posición cada 15 s y marca las clases completadas.

**Acceptance Scenarios**:

1. **Given** mis inscripciones, **When** abro "Mis cursos", **Then** veo cada curso con su avance y, si es gratuito, cuándo cierra el acceso; vencidos aparecen como tales.
2. **Given** una clase con progreso previo, **When** la abro, **Then** el video empieza en mi posición guardada.
3. **Given** que veo la clase, **When** pasan 15 s de reproducción, **Then** se envía un latido con mi posición; al pausar se envía otro.
4. **Given** una clase completada, **When** veo el temario, **Then** aparece marcada y el avance del curso se actualiza.
5. **Given** un curso sin acceso, **When** intento abrir una clase, **Then** veo cómo obtener acceso.

### User Story 3 - Preguntar al asistente sobre la clase (Priority: P1)

En un panel lateral escribo una pregunta y veo la respuesta aparecer en streaming con citas `[mm:ss]` clicables que mueven el video.

**Acceptance Scenarios**:

1. **Given** una clase con asistente disponible, **When** pregunto, **Then** la respuesta llega en streaming y las citas llevan el video a ese minuto.
2. **Given** el límite de 20 mensajes por hora, **When** lo supero, **Then** veo cuándo podré volver a preguntar.
3. **Given** que el proveedor de IA falla, **When** pregunto, **Then** veo el aviso y puedo seguir viendo la clase.
4. **Given** una pantalla pequeña, **When** abro el asistente, **Then** aparece como hoja inferior que se cierra con Escape o el botón.

### User Story 4 - Mis certificados y mis compras (Priority: P2)

Descargo el PDF de mis certificados y consulto el historial de compras.

**Acceptance Scenarios**:

1. **Given** certificados emitidos, **When** abro "Mis certificados", **Then** veo la lista con su código, el enlace de verificación y un botón para descargar el PDF.
2. **Given** compras, **When** abro "Mis compras", **Then** las veo de la más reciente a la más antigua con su monto, cupón y estado.

### User Story 5 - Límite de sesiones (Priority: P2)

Si inicio sesión en un tercer dispositivo, la sesión más antigua se cierra y recibe un aviso claro al volver.

**Acceptance Scenarios**:

1. **Given** dos sesiones activas, **When** inicio una tercera, **Then** veo qué sesión se cerró.
2. **Given** una sesión cerrada por el límite, **When** hago una acción, **Then** soy llevado a ingresar con el motivo explicado.

## Requirements _(mandatory)_

- **FR-001**: El checkout MUST usar una clave de idempotencia estable por intento, no enviar datos de tarjeta a nuestros servicios y mostrar los resultados 201, 200, 202, 402, 409, 429 y 503 en español.
- **FR-002**: "Mis cursos", el reproductor, "Mis compras" y "Mis certificados" MUST exigir sesión y llevar al ingreso con retorno.
- **FR-003**: El reproductor MUST retomar la posición, enviar latidos cada 15 s con reproducción, y marcar el progreso.
- **FR-004**: El chat MUST mostrar la respuesta en streaming (SSE), tratar los errores previos al flujo y el evento `error`, y ofrecer citas clicables que muevan el video.
- **FR-005**: El panel del asistente MUST ser colapsable en escritorio y hoja inferior en móvil, con foco gestionado y accesible por teclado.
- **FR-006**: Las llamadas autenticadas MUST renovar el token de forma transparente y manejar `SESSION_EVICTED`.
- **FR-007**: Los certificados MUST descargarse solo con sesión del dueño.
- **FR-008**: Toda la interfaz en español, WCAG 2.1 AA (verificado con axe) y 360 px sin desplazamiento horizontal.

## Success Criteria _(mandatory)_

- **SC-001**: Los 6 flujos E2E de la propuesta (registro y login; compra con tarjeta de prueba; curso gratuito y retomar clase; asistente con cita; certificado y verificación; límite de sesiones) pasan en CI.
- **SC-002**: Un doble clic en "Pagar" nunca produce dos claves distintas.
- **SC-003**: Las páginas nuevas pasan axe (WCAG 2.1 A/AA) sin violaciones.
- **SC-004**: El primer texto del asistente aparece en la interfaz apenas llega el primer evento `token` (sin esperar al final).

## Assumptions

- La pasarela real (Culqi.js) y la reproducción con un video real de Stream se prueban con credenciales del usuario; aquí se usan los adaptadores falsos.

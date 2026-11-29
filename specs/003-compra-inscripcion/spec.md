# Feature Specification: Módulo de Compra e Inscripción

**Feature Branch**: `003-compra-inscripcion`

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "Compra e inscripción (RF-09 a RF-13). El estudiante con correo verificado compra un curso de pago (tarjeta o Yape) o se inscribe gratis en un curso gratuito dentro de su ventana de acceso. Un mismo intento nunca cobra dos veces. Tras confirmar el pago obtiene acceso inmediato. La Dirección crea cupones de descuento (porcentaje, vigencia, usos máximos). El estudiante ve su historial de compras. Al cerrar la ventana de un curso gratuito se pierde el acceso."

## Decisiones autónomas

Modo autónomo: no hay ronda de preguntas; estas son las decisiones tomadas y su motivo.

- **DA-001 Reembolsos fuera de alcance.** No se implementan reembolsos ni contracargos (la propuesta no los define en RF-09 a RF-13). Motivo: simplicidad (constitución X).
- **DA-002 Un cupón por compra, solo porcentaje.** Descuento del 1 al 100 %. Un cupón del 100 % deja el curso a precio cero y se trata como inscripción de pago sin cobro. Motivo: RF-11 solo pide porcentaje, vigencia y usos máximos.
- **DA-003 Acceso de pago permanente.** La inscripción pagada no vence. Solo la inscripción gratuita tiene fecha de cierre. Motivo: modelo de datos de la propuesta (`expires_at` solo aplica a FREE).
- **DA-004 Un curso gratuito se inscribe una vez.** Tras vencer la ventana, el estudiante no puede reinscribirse en el mismo curso; el acceso se pierde, no se borra el registro. Motivo: índice único (usuario, curso) de la propuesta.
- **DA-005 Datos del curso por la API pública del catálogo.** Precio, modalidad, ventana y estado se leen de la API pública del catálogo, con una copia en caché de corta vida; nunca de la base de catalog (constitución, restricciones técnicas). Motivo: el evento `course.published` no incluye precio.
- **DA-006 Moneda soles (PEN) y montos en céntimos.** Motivo: pasarela peruana (Culqi).
- **DA-007 Pago pendiente.** Si la pasarela no responde, el intento queda "pendiente" y se resuelve por el aviso (webhook) de la pasarela o por consulta posterior; el estudiante ve el estado "en proceso". Motivo: flujo alterno (c) del CU-03.
- **DA-008 Una compra a la vez por estudiante y curso.** Mientras haya un intento pendiente para el mismo estudiante y curso, no se acepta otro con distinta clave. Motivo: "nunca cobra dos veces" también ante dobles clics con claves distintas.
- **DA-009 Correo verificado.** Se exige el indicador de correo verificado del token de sesión del módulo de autenticación.
- **DA-011 Otros servicios no consultan por API.** Catálogo, progreso y el resto reciben los eventos de inscripción y mantienen su propia proyección (constitución: comunicación por API pública o mensajería); el servicio solo responde la consulta de acceso del propio usuario.
- **DA-010 Auditoría ligera.** La creación y desactivación de cupones registra quién y cuándo (RF-23 completo queda para otra spec).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Comprar un curso de pago con acceso inmediato (Priority: P1) 🎯 MVP

Un estudiante con sesión y correo verificado compra un curso de pago con tarjeta o Yape (con un token de pago generado por la pasarela). Al confirmarse el cobro queda inscrito y puede acceder al curso de inmediato. Si repite el mismo intento (doble clic, reintento por red lenta), no se le cobra otra vez y recibe el resultado original.

**Why this priority**: es el flujo que genera valor y sin él no hay cursos de pago accesibles.

**Independent Test**: con un curso de pago publicado y una pasarela simulada, el estudiante compra; se crea el pago y la inscripción; repetir la petición con la misma clave devuelve el resultado original con un solo cobro; un pago rechazado no crea inscripción.

**Acceptance Scenarios**:

1. **Given** un estudiante con correo verificado que no tiene el curso, **When** envía una compra con token de pago y clave de idempotencia, **Then** se cobra el precio vigente una vez, se registra el pago, queda inscrito y se publica el evento de inscripción.
2. **Given** una compra ya procesada, **When** llega la misma clave de idempotencia con los mismos datos, **Then** se devuelve el resultado original sin cobrar de nuevo.
3. **Given** una clave ya usada, **When** llega con otro curso o token distinto, **Then** se rechaza con un error de conflicto sin cobrar.
4. **Given** una pasarela que rechaza el cargo, **When** el estudiante compra, **Then** ve el motivo en español, no se crea inscripción y puede reintentar con una clave nueva.
5. **Given** una pasarela que no responde, **When** el estudiante compra, **Then** el pago queda pendiente (sin inscripción aún) y, al llegar la confirmación por webhook verificado, se inscribe sin cobrar de nuevo.
6. **Given** dos peticiones concurrentes con la misma clave, **When** se procesan a la vez, **Then** solo una cobra y la otra recibe el resultado o un aviso de "en proceso".
7. **Given** un estudiante ya inscrito, **When** intenta comprar el mismo curso, **Then** se rechaza sin cobrar.
8. **Given** un usuario sin correo verificado, sin sesión, docente o Dirección, **When** intenta comprar, **Then** se rechaza (401/403) sin cobrar.
9. **Given** un curso no publicado o inexistente, **When** se intenta comprar, **Then** se rechaza con "curso no disponible".

---

### User Story 2 - Inscribirse gratis en un curso gratuito dentro de su ventana (Priority: P1)

El estudiante con correo verificado se inscribe en un curso gratuito por tiempo limitado mientras la ventana de acceso esté abierta. Su acceso vence al cerrarse la ventana.

**Why this priority**: RF-13 es de prioridad Alta y no depende de la pasarela.

**Independent Test**: con un curso gratuito con ventana, inscribirse dentro de la ventana crea la inscripción con fecha de cierre; fuera de ella se rechaza; tras el cierre el acceso deja de ser válido.

**Acceptance Scenarios**:

1. **Given** un curso gratuito con ventana abierta, **When** el estudiante se inscribe, **Then** queda inscrito con vencimiento igual al fin de la ventana y se publica el evento de inscripción.
2. **Given** una ventana aún no iniciada o ya cerrada, **When** intenta inscribirse, **Then** se rechaza con un mensaje que indica las fechas.
3. **Given** una inscripción gratuita, **When** llega el fin de la ventana, **Then** la verificación de acceso devuelve "sin acceso" y se publica el evento de cierre de acceso.
4. **Given** una inscripción repetida al mismo curso, **When** se reenvía, **Then** se devuelve la inscripción existente sin duplicar.
5. **Given** un curso de pago, **When** se intenta la ruta gratuita, **Then** se rechaza.

---

### User Story 3 - Aplicar un cupón de descuento (Priority: P2)

La Dirección crea cupones (código, porcentaje, vigencia, usos máximos) y los desactiva. El estudiante ingresa un cupón al comprar y paga el precio con descuento.

**Why this priority**: RF-11 es Media; la compra funciona sin cupones.

**Independent Test**: crear un cupón, comprar con él y comprobar el monto cobrado, el contador de usos y el rechazo de cupones vencidos, agotados o inexistentes.

**Acceptance Scenarios**:

1. **Given** un cupón vigente con usos disponibles, **When** el estudiante compra con él, **Then** se cobra el precio menos el porcentaje, se registra el cupón en el pago y aumenta su contador de usos.
2. **Given** un cupón vencido, desactivado, agotado o inexistente, **When** se usa, **Then** la compra se rechaza con un motivo claro y no se cobra.
3. **Given** un cupón con un solo uso y dos compras concurrentes, **When** se procesan a la vez, **Then** solo una lo consume.
4. **Given** una compra con cupón que luego es rechazada por la pasarela, **When** termina, **Then** el uso del cupón se libera.
5. **Given** un cupón del 100 %, **When** se usa, **Then** el estudiante se inscribe sin cobro.
6. **Given** un usuario que no es Dirección, **When** intenta crear un cupón, **Then** recibe 403.
7. **Given** un código de cupón ya existente, **When** la Dirección crea otro igual (sin distinguir mayúsculas), **Then** se rechaza por duplicado.
8. **Given** el estudiante, **When** consulta el precio con un cupón antes de pagar, **Then** ve el monto final sin consumir el cupón.

---

### User Story 4 - Ver el historial de compras (Priority: P3)

El estudiante ve su lista de compras e inscripciones (curso, monto, cupón, estado y fecha), de la más reciente a la más antigua, paginada.

**Why this priority**: RF-12 es Baja.

**Independent Test**: tras varias compras, el historial muestra solo las del usuario, ordenadas y paginadas.

**Acceptance Scenarios**:

1. **Given** un estudiante con compras, **When** consulta su historial, **Then** ve únicamente las suyas, con estado (pagado, pendiente, rechazado) y monto.
2. **Given** otro usuario, **When** pide el historial de un tercero, **Then** nunca ve datos ajenos.
3. **Given** un estudiante sin compras, **When** consulta, **Then** recibe lista vacía.

---

### User Story 5 - Verificar el acceso de un estudiante a un curso (Priority: P1)

Otros servicios (catálogo, progreso, asistente) necesitan saber si un estudiante tiene acceso vigente a un curso. El servicio emite eventos de inscripción creada y de acceso cerrado; el estudiante puede consultar su propio acceso. El catálogo sustituye su verificador falso por una proyección alimentada por esos eventos.

**Why this priority**: sin ella el acceso otorgado no tiene efecto en el resto de la plataforma.

**Independent Test**: tras inscribirse, el evento aparece en el stream y la consulta de acceso devuelve "con acceso"; tras vencer la ventana gratuita devuelve "sin acceso".

**Acceptance Scenarios**:

1. **Given** una inscripción nueva, **When** se confirma, **Then** se publica `enrollment.created` de forma durable (outbox) y al menos una vez.
2. **Given** una inscripción gratuita vencida, **When** un proceso periódico la detecta, **Then** se publica `enrollment.expired` una sola vez.
3. **Given** el catálogo consumiendo los eventos, **When** el estudiante se inscribe o su acceso vence, **Then** puede o no puede reseñar según corresponda.

### Edge Cases

- Reinicio o caída del servicio entre el cobro y el registro: el cargo se reconcilia con el aviso de la pasarela o una consulta; nunca queda un cobro sin inscripción ni inscripción sin cobro confirmado.
- Webhook repetido, desordenado o con firma inválida: es idempotente y se rechaza si la firma no es válida.
- El precio del curso cambia entre el detalle y el pago: se cobra el precio vigente al procesar y la respuesta lo indica.
- Redis no disponible: no se procesan compras (falla cerrada, sin riesgo de doble cobro); la base conserva el índice único como segunda barrera.
- Catálogo no disponible: se usa la copia en caché si existe; si no, error 503 sin cobrar.
- Cupón con mayúsculas/minúsculas o espacios distintos: se normaliza.
- Ventana gratuita que cambia después de inscribirse: el vencimiento de las inscripciones existentes no cambia.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: El sistema MUST permitir comprar un curso de pago con tarjeta o Yape mediante un token de pago de la pasarela, solo a estudiantes autenticados con correo verificado.
- **FR-002**: El sistema MUST exigir una clave de idempotencia por intento de compra y MUST garantizar que una misma clave nunca genere más de un cargo, incluso con peticiones concurrentes.
- **FR-003**: El sistema MUST devolver el resultado original al repetirse una clave con la misma solicitud y rechazar con conflicto una clave reutilizada con una solicitud distinta.
- **FR-004**: El sistema MUST impedir comprar un curso ya poseído y MUST rechazar cursos no publicados.
- **FR-005**: El sistema MUST registrar pago e inscripción de forma atómica al confirmarse el cargo y otorgar acceso inmediato.
- **FR-006**: El sistema MUST dejar pendiente el pago cuando la pasarela no responde y resolverlo con un webhook de confirmación cuya firma se verifique, de forma idempotente.
- **FR-007**: El sistema MUST mostrar al estudiante el motivo de rechazo del pago, en español.
- **FR-008**: El sistema MUST permitir inscribirse gratis en cursos gratuitos solo dentro de su ventana de acceso, con vencimiento igual al fin de la ventana.
- **FR-009**: El sistema MUST dejar de otorgar acceso al vencer una inscripción gratuita y MUST publicar el evento de vencimiento una vez.
- **FR-010**: El sistema MUST permitir a la Dirección crear, listar y desactivar cupones con código único (sin distinguir mayúsculas), porcentaje 1–100, vigencia y usos máximos.
- **FR-011**: El sistema MUST aplicar el cupón al precio, validar vigencia, estado y usos de forma atómica y MUST liberar el uso si el cobro falla.
- **FR-012**: El sistema MUST ofrecer una cotización del precio final con cupón sin consumirlo.
- **FR-013**: El sistema MUST ofrecer al estudiante su historial de compras paginado, solo con sus propios datos.
- **FR-014**: El sistema MUST ofrecer al estudiante la consulta de su propio acceso vigente a un curso y la lista de sus inscripciones; los demás servicios se alimentan de los eventos (DA-011).
- **FR-015**: El sistema MUST publicar `enrollment.created` y `enrollment.expired` mediante outbox transaccional en Redis Streams, con entrega al menos una vez.
- **FR-016**: El catálogo MUST reemplazar su verificador de inscripciones por una proyección alimentada por esos eventos, sin leer la base de compra.
- **FR-017**: El sistema MUST validar toda entrada en el borde, limitar la tasa de intentos de compra por usuario y no almacenar datos de tarjeta (solo el token y el identificador del cargo).
- **FR-018**: Todos los mensajes al usuario MUST estar en español; los errores MUST usar los códigos y el formato de error compartido.
- **FR-019**: El servicio MUST ser sin estado, usar PgBouncer, un esquema `purchase` propio, exponer `GET /health` y mantener `openapi.yaml` actualizado.
- **FR-020**: La pasarela MUST usarse mediante un puerto con adaptador real configurable por variables de entorno y un adaptador falso para pruebas; el repositorio nunca contiene credenciales.
- **FR-021**: El sistema MUST registrar quién crea o desactiva un cupón y cuándo.

### Key Entities

- **Pago (Payment)**: intento de cobro de un usuario por un curso; monto, cupón aplicado, pasarela, identificador del cargo, estado (pendiente, pagado, rechazado), clave de idempotencia única.
- **Inscripción (Enrollment)**: acceso de un usuario a un curso; tipo (pagada o gratuita), fecha de vencimiento (solo gratuitas); única por (usuario, curso).
- **Cupón (Coupon)**: código único, porcentaje, vigencia, usos máximos y usados, estado activo, autor.
- **Evento de inscripción**: `enrollment.created` y `enrollment.expired` con usuario, curso y fecha.
- **Copia del curso**: precio, modalidad, ventana y estado obtenidos del catálogo, con vida corta.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Cuando un mismo intento de compra se envía 50 veces, incluso en paralelo, se realiza exactamente un cobro y una inscripción.
- **SC-002**: Tras confirmarse un pago, el estudiante tiene acceso en menos de 2 segundos y el catálogo lo refleja en menos de 10 segundos.
- **SC-003**: Ningún cobro queda sin inscripción ni inscripción de pago sin cobro confirmado, tras fallos simulados de la pasarela, de Redis o del propio servicio.
- **SC-004**: Con un cupón de N usos y mucha concurrencia, nunca se consumen más de N usos.
- **SC-005**: El 95 % de las compras y consultas de acceso responde en menos de 1 segundo con 500 peticiones por segundo sostenidas (sin contar la pasarela).
- **SC-006**: El 100 % de los accesos gratuitos se cierra a más tardar 5 minutos después del fin de la ventana.
- **SC-007**: El 100 % de los mensajes de error al usuario está en español.

## Assumptions

- La autenticación, los roles y el indicador de correo verificado provienen del módulo de autenticación (claves públicas JWKS).
- La pasarela real (Culqi en modo integración) se configura por variables de entorno; la entrega usa el adaptador falso mientras no existan llaves de prueba.
- El checkout web y el envío de correos pertenecen a otras specs (009 y 007); aquí solo se publican los eventos.
- Los cursos gratuitos y de pago se distinguen por la modalidad del catálogo.

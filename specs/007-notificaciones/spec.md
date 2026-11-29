# Feature Specification: Notificaciones por correo

**Feature Branch**: `007-notificaciones`

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "Notificaciones (RF-20). Correos de verificación de cuenta, recuperación de contraseña, compra confirmada, cierre próximo de acceso gratuito (3 días antes), certificado emitido y decisión de la Dirección sobre un curso."

## Decisiones autónomas

- **DA-001 Servicio de consumo, sin API pública.** `notification-worker` solo expone `GET /health`; consume los streams `notifications:email` (auth), `purchase:events`, `certificate:events` y `catalog:events` con el grupo `notification-worker`.
- **DA-002 Correo del destinatario por la API interna de `auth`** (`GET /internal/users/{id}/contact`, token de servicio). Los eventos de compra, certificado y catálogo solo traen `userId`; el correo nunca viaja por ellos ni se guarda en la base del worker.
- **DA-003 Título del curso por la API pública del catálogo** (`GET /courses/{slug}`) para el correo de compra; si no existe se usa el identificador del curso.
- **DA-004 Idempotencia por clave de deduplicación** (`tipo:id del evento`) en `notification.sent`, con reclamo previo al envío (un solo envío aunque dos instancias reciban el mismo mensaje) y recuperación si un envío quedó a medias (> 5 min).
- **DA-005 Reintentos y cola de fallidos.** Un fallo (SMTP caído, `auth` no responde) no se confirma: el mensaje se reclama y reintenta. Tras 5 intentos pasa al stream `notifications:dead` (sin enlaces ni tokens) y se confirma; las claves de intentos viven en Redis.
- **DA-006 Aviso de cierre próximo a 3 días.** El worker registra las inscripciones gratuitas (`enrollment.created` con vencimiento) en `notification.expirations`; un trabajo periódico (cada hora, con `SKIP LOCKED`) envía el aviso a quienes vencen en ≤ 3 días y aún no lo recibieron.
- **DA-007 Correos de texto y HTML en español**, con valores escapados (nombres, motivos) y sin imágenes remotas; sin rastreo.
- **DA-008 SMTP configurable.** Adaptador `nodemailer` (Mailpit en el compose para desarrollo; cualquier SMTP real por variables de entorno) y adaptador falso en memoria para pruebas. Las credenciales nunca van al repositorio.
- **DA-009 Privacidad en logs.** No se registran correos completos ni enlaces con token; se registra el tipo, el id del evento y el id de usuario.
- **DA-010 Decisión de la Dirección:** autorización inicial (`course.published`), cambio sensible autorizado (`course.change_approved`) y rechazo con motivo (`course.rejected`); el destinatario es el docente dueño.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Correos de cuenta: verificación y recuperación (Priority: P1) 🎯 MVP

Al registrarse o pedir recuperar su contraseña, la persona recibe un correo en español con el enlace y su vigencia.

**Acceptance Scenarios**:

1. **Given** un mensaje `verify_email` en `notifications:email`, **When** se procesa, **Then** se envía un correo con el enlace de verificación y su vencimiento, y no se registra el enlace en logs.
2. **Given** un mensaje `reset_password`, **When** se procesa, **Then** se envía el correo de recuperación.
3. **Given** el mismo mensaje entregado dos veces o a dos instancias, **When** se procesa, **Then** se envía un solo correo.
4. **Given** que el SMTP falla, **When** se procesa, **Then** no se pierde: se reintenta; a los 5 intentos pasa a la cola de fallidos sin el enlace.

### User Story 2 - Compra, certificado y decisión de la Dirección (Priority: P2)

El estudiante recibe un correo al confirmarse su compra y otro al emitirse su certificado; el docente recibe la decisión de la Dirección sobre su curso.

**Acceptance Scenarios**:

1. **Given** `payment.confirmed`, **When** se procesa, **Then** el comprador recibe un correo con el curso, el monto y la fecha.
2. **Given** `certificate.issued`, **When** se procesa, **Then** el estudiante recibe el código y el enlace público de verificación.
3. **Given** `course.published`, `course.change_approved` o `course.rejected`, **When** se procesan, **Then** el docente recibe el resultado (con el motivo en el rechazo).
4. **Given** una cuenta inexistente o un evento malformado, **When** se procesa, **Then** se descarta con registro y no bloquea al grupo.
5. **Given** que `auth` no responde, **When** se procesa, **Then** se reintenta.

### User Story 3 - Aviso de cierre próximo del acceso gratuito (Priority: P2)

Quien tiene una inscripción gratuita recibe un aviso cuando faltan 3 días o menos para el cierre de su acceso, una sola vez.

**Acceptance Scenarios**:

1. **Given** una inscripción gratuita que vence en 3 días o menos, **When** corre el trabajo periódico, **Then** se envía un aviso con la fecha de cierre.
2. **Given** que ya se avisó, **When** vuelve a correr, **Then** no se repite (ni con varias instancias).
3. **Given** una inscripción ya vencida o de pago, **When** corre, **Then** no se avisa.

## Requirements _(mandatory)_

- **FR-001**: El sistema MUST consumir los cuatro streams con un grupo de consumidores (al-menos-una-vez, `XACK` solo tras enviar o descartar, reclamo de pendientes).
- **FR-002**: El sistema MUST enviar cada correo una sola vez (clave de deduplicación con reclamo previo al envío).
- **FR-003**: El sistema MUST reintentar los fallos transitorios y, tras 5 intentos, mover el mensaje al stream `notifications:dead` sin datos sensibles.
- **FR-004**: El sistema MUST resolver el correo del destinatario por la API interna de `auth` y nunca guardarlo ni registrarlo completo.
- **FR-005**: El sistema MUST usar plantillas en español con texto y HTML escapado.
- **FR-006**: El sistema MUST avisar el cierre próximo (≤ 3 días) de las inscripciones gratuitas, una sola vez, con un trabajo periódico seguro entre instancias.
- **FR-007**: El envío MUST ir detrás de un puerto `EmailSender` con adaptador SMTP configurable y adaptador falso.
- **FR-008**: `GET /health` MUST comprobar PostgreSQL, Redis; `openapi.yaml` actualizado; sin estado en la instancia.

## Success Criteria _(mandatory)_

- **SC-001**: El 95 % de los correos transaccionales sale en menos de 30 s desde que se publica el evento.
- **SC-002**: Con 100 repeticiones del mismo evento (en paralelo) se envía exactamente 1 correo.
- **SC-003**: Ningún fallo del SMTP pierde un correo: o se entrega o queda en la cola de fallidos tras 5 intentos.
- **SC-004**: Cada inscripción gratuita recibe a lo sumo 1 aviso de cierre, entre 3 días antes y el vencimiento.
- **SC-005**: Ningún log ni mensaje de la cola de fallidos contiene enlaces con token.

## Assumptions

- La web (spec 008) sirve `/verificar-correo`, `/restablecer` y `/verificar/{código}`; el correo usa los enlaces que ya traen los eventos o `PUBLIC_WEB_URL`.

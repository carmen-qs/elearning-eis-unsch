# Feature Specification: Reproducción y Progreso

**Feature Branch**: `004-reproduccion-progreso`

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "Reproducción y progreso (RF-14, RF-15). Solo los inscritos reproducen las clases; el sistema guarda el minuto y las clases completadas (90 % visto o más), retoma donde quedó y calcula el avance del curso. Debe soportar a miles de estudiantes viendo clases a la vez enviando su posición cada 15 s."

## Decisiones autónomas

- **DA-001 Inscripción por proyección propia.** El servicio no consulta a `purchase`: mantiene `progress.enrollments` alimentada por `purchase:events` (grupo `progress`), igual que el catálogo. Motivo: comunicación por mensajería (constitución), y el latido no puede depender de otra API.
- **DA-002 Temario por el endpoint interno del catálogo.** Duración, orden y UID de video de cada clase salen de `GET /internal/courses/{courseId}/outline` (token de servicio), con copia de 5 min en Redis. El UID del video no se expone por sí solo: el navegador solo recibe la URL firmada (el token firmado lo contiene, como exige Cloudflare Stream, y sin el token el UID no sirve). Motivo: el catálogo público no expone el UID.
- **DA-003 Clase completada al ≥ 90 %.** `posición ≥ 0.9 × duración`; es pegajosa (una vez completada no se desmarca aunque el estudiante retroceda).
- **DA-004 Avance del curso = clases completadas / total de clases** (entero 0–100). El curso se considera terminado con `avance ≥ minProgressPct` del curso (si el curso no define porcentaje, 100 %). Se emite `course.completed` una sola vez por (estudiante, curso).
- **DA-005 Latidos en Redis y volcado cada 30 s.** El latido (`POST /progress/heartbeat`) solo escribe en Redis; un trabajo periódico vuelca por lotes a PostgreSQL (UPSERT) y registra eventos de progreso en una tabla particionada por mes. Un fallo del proceso pierde, como máximo, los últimos ~30 s de posición, nunca una clase completada ya volcada.
- **DA-006 URL firmada de 1 h, sin cookies.** `POST /playback/lessons/{lessonId}` devuelve `{ url, expiresAt, resumePositionSeconds }`; el adaptador de Cloudflare firma un JWT RS256 local (sin llamar a la red) y el falso devuelve una URL de prueba. Sin UID de video asignado ⇒ 409 `VIDEO_NOT_AVAILABLE`.
- **DA-007 Posición válida.** La posición se limita a `[0, duración]`; un latido con posición mayor se recorta. Latidos por clase limitados a 1 cada 5 s por estudiante (los que excedan se aceptan sin efecto: `204`), para impedir inundaciones.
- **DA-008 Acceso gratuito vencido.** Al vencer la inscripción gratuita no se puede reproducir ni registrar latidos (403); el progreso ya guardado se conserva y puede consultarse.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Reproducir una clase solo si estoy inscrito (Priority: P1) 🎯 MVP

El estudiante inscrito pide reproducir una clase y recibe una URL firmada de 1 hora y la posición donde se quedó. Quien no está inscrito, o cuyo acceso gratuito venció, no la recibe.

**Independent Test**: con un estudiante inscrito y otro no, solicitar la reproducción; el primero recibe URL y posición de retoma, el segundo 403.

**Acceptance Scenarios**:

1. **Given** un inscrito con acceso vigente, **When** pide reproducir una clase de su curso, **Then** recibe una URL firmada que vence en 1 hora y la posición de retoma (0 si es la primera vez).
2. **Given** un estudiante sin inscripción, o con la gratuita vencida, **When** pide reproducir, **Then** recibe 403 sin URL.
3. **Given** una clase inexistente o de un curso no publicado, **When** se pide, **Then** 404.
4. **Given** una clase sin video asignado, **When** se pide, **Then** 409 `VIDEO_NOT_AVAILABLE`.
5. **Given** un docente o la Dirección, **When** piden reproducir, **Then** 403 (solo estudiantes inscritos).

### User Story 2 - Guardar mi posición y retomar donde quedé (Priority: P1)

Mientras ve la clase, el reproductor envía la posición cada 15 s. Al volver, el estudiante retoma ahí. Al llegar al 90 % la clase queda completada.

**Independent Test**: enviar latidos crecientes; consultar el progreso (aun antes del volcado) y ver la posición; superar el 90 % marca la clase completada y queda tras el volcado.

**Acceptance Scenarios**:

1. **Given** un inscrito, **When** envía un latido con su posición, **Then** responde 204 en milisegundos y la posición se ve de inmediato en su consulta de progreso.
2. **Given** latidos acumulados, **When** pasa el volcado (≤ 30 s), **Then** posición y estado quedan en la base de datos y sobreviven a un reinicio del servicio.
3. **Given** una posición ≥ 90 % de la duración, **When** se registra, **Then** la clase queda completada y no se desmarca al retroceder.
4. **Given** un estudiante sin acceso, **When** envía un latido, **Then** 403 y nada se guarda.
5. **Given** una posición negativa, fuera de la duración o una clase de otro curso, **When** se envía, **Then** se rechaza (400/404) o se recorta a la duración.

### User Story 3 - Ver el avance de mi curso y recibir el aviso de curso terminado (Priority: P2)

El estudiante ve, por curso, el estado de cada clase y el porcentaje de avance. Al alcanzar el porcentaje mínimo del curso se emite una sola vez `course.completed`.

**Acceptance Scenarios**:

1. **Given** clases completadas, **When** consulta el curso, **Then** ve avance = completadas / total y el estado de cada clase.
2. **Given** el avance llega al mínimo del curso, **When** se vuelca, **Then** se emite `course.completed` exactamente una vez, aunque se repitan volcados o corran varias instancias.
3. **Given** un estudiante nuevo, **When** consulta, **Then** avance 0 y ninguna clase completada.
4. **Given** otro estudiante, **When** consulta, **Then** nunca ve datos ajenos.

### Edge Cases

- Redis no disponible: los latidos y la reproducción fallan cerrados con 503 (sin perder lo ya volcado); la lectura del progreso responde desde la base de datos.
- Catálogo no disponible: se usa la copia del temario; si no existe, 503.
- Dos instancias volcando a la vez: el reclamo con versión impide pérdidas y duplicados.
- Cambia el temario del curso (clases agregadas/quitadas): el avance se recalcula con el temario vigente.

## Requirements _(mandatory)_

- **FR-001**: El sistema MUST entregar una URL firmada de 1 hora solo a estudiantes con inscripción vigente y MUST rechazar a los demás.
- **FR-002**: El sistema MUST aceptar latidos de posición (cada 15 s) solo de inscritos, recortar la posición a la duración y responder sin tocar PostgreSQL.
- **FR-003**: El sistema MUST volcar los latidos a PostgreSQL por lotes cada 30 s, sin perder actualizaciones concurrentes ni duplicarlas.
- **FR-004**: El sistema MUST marcar una clase como completada al ≥ 90 % de su duración y no desmarcarla.
- **FR-005**: El sistema MUST devolver la posición de retoma y el progreso de un curso, incluyendo latidos aún no volcados.
- **FR-006**: El sistema MUST calcular el avance del curso y emitir `course.completed` una sola vez al alcanzar el mínimo.
- **FR-007**: El sistema MUST mantener su proyección de inscripciones desde `purchase:events` y cerrar el acceso al vencer la gratuita.
- **FR-008**: El sistema MUST registrar eventos de progreso en una tabla particionada por mes y crear las particiones futuras automáticamente.
- **FR-009**: El adaptador de video MUST ser un puerto (`VideoSigner`) con adaptador de Cloudflare Stream (configurable) y adaptador falso; el navegador nunca recibe el UID suelto: solo la URL firmada.
- **FR-010**: Errores y mensajes MUST estar en español; `openapi.yaml` actualizado; sin estado en la instancia; `GET /health`.

### Key Entities

- **Inscripción (proyección)**: usuario, curso, vencimiento.
- **Progreso de clase**: usuario, clase, curso, posición, completada, actualizado.
- **Evento de progreso**: registro mensual de cada volcado de posición.
- **Finalización de curso**: usuario, curso, fecha; única.

## Success Criteria _(mandatory)_

- **SC-001**: Con 3 000 estudiantes enviando un latido cada 15 s (≈ 200 por segundo) el 95 % responde en menos de 100 ms y sin errores.
- **SC-002**: Tras un reinicio, el estudiante recupera su posición con una diferencia máxima de 30 s respecto de la última enviada.
- **SC-003**: El 100 % de las clases con ≥ 90 % visto aparecen como completadas tras un volcado.
- **SC-004**: `course.completed` se emite exactamente una vez por estudiante y curso bajo volcados concurrentes.
- **SC-005**: Un estudiante sin acceso vigente nunca obtiene una URL ni guarda progreso.

## Assumptions

- Las inscripciones llegan por `purchase:events`; el reproductor web es la spec 009.
- Los videos están en Cloudflare Stream con `requireSignedURLs`; el UID lo asigna el docente en el catálogo.
- Certificados y notificaciones consumen `course.completed` en sus propias specs.

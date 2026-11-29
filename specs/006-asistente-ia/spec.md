# Feature Specification: Asistente IA

**Feature Branch**: `006-asistente-ia`

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "Asistente IA (RF-16, RF-17). En un panel lateral de la clase, el estudiante inscrito pregunta sobre esa clase; el asistente responde en español solo con lo dicho en la clase, cita el minuto [mm:ss] y lo dice si el tema no se trató. Máximo 20 mensajes por hora. Si el proveedor de IA falla, el resto de la clase sigue funcionando."

## Decisiones autónomas

- **DA-001 Respuesta por Server-Sent Events.** `POST /ai/lessons/{lessonId}/chat` responde `text/event-stream` con eventos `token`, `done` y `error`. Los rechazos previos al flujo (sin acceso, límite, validación) son errores JSON normales. Motivo: primer texto en < 3 s (propuesta 3.3.2).
- **DA-002 Solo se contesta con lo recuperado.** Se recuperan los 5 fragmentos más cercanos de **esa clase**; si no hay fragmentos o la similitud es insuficiente, se responde con el mensaje fijo "no se trató en esta clase" **sin llamar al LLM** (ahorra costo y evita alucinaciones).
- **DA-003 Citas `[mm:ss]`.** El prompt instruye citar el minuto de inicio del fragmento usado; además el evento `done` devuelve las citas estructuradas (`startSeconds`, `label`) de los fragmentos entregados al modelo, para que el reproductor las haga clicables (spec 009).
- **DA-004 Límite de 20 mensajes por hora y por estudiante** con ventana deslizante en Redis; las respuestas servidas desde la caché también cuentan. El rechazo es 429 con `Retry-After` y el mensaje indica cuándo podrá preguntar de nuevo.
- **DA-005 Caché de respuestas de 24 h** por (clase, pregunta normalizada). Solo se cachean respuestas completas y correctas (no los mensajes de respaldo ni los errores).
- **DA-006 Resiliencia.** Tiempo máximo de 20 s al LLM; interruptor de circuito (5 fallos seguidos abren 30 s). Si el proveedor falla, el evento `error` trae el aviso en español y la clase sigue funcionando; el resto de los servicios no se ven afectados.
- **DA-007 Embeddings locales** multilingües (`multilingual-e5-small`, 384 dimensiones, con Transformers.js) detrás del puerto `EmbeddingProvider`; adaptador falso determinista para pruebas. El modelo se descarga una vez al primer uso (variable `EMBEDDING_CACHE_DIR`).
- **DA-008 LLM por API compatible con OpenAI** (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`): cubre proveedores gratuitos o locales sin cambiar código. `FakeLlmProvider` para pruebas; nunca credenciales en el repositorio.
- **DA-009 Ingesta por subtítulos de Cloudflare Stream** (puerto `CaptionsClient`): se dispara por webhook de Stream (firma `Webhook-Signature`) o por un endpoint interno con token de servicio; es idempotente por hash del VTT.
- **DA-010 Inscripción por proyección propia** de `purchase:events` (grupo `ai-assistant`), como progress.
- **DA-011 Privacidad.** Se guarda la pregunta y la respuesta por estudiante y clase (historial para el docente en la spec 010 solo agregado y anonimizado); la lista de mensajes propia no se expone en esta versión.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Preguntar sobre la clase y recibir una respuesta con citas (Priority: P1) 🎯 MVP

El estudiante inscrito escribe una pregunta en el panel lateral y recibe, en streaming y en español, una respuesta basada solo en la transcripción de esa clase, con el minuto [mm:ss]. Si el tema no se trató, lo dice.

**Acceptance Scenarios**:

1. **Given** una clase con transcripción ingerida, **When** un inscrito pregunta algo tratado, **Then** recibe tokens en streaming, un evento final con las citas (minuto y etiqueta) y la respuesta queda guardada.
2. **Given** una pregunta sobre un tema no tratado, **When** se hace, **Then** la respuesta dice que no se trató en esta clase, sin llamar al LLM.
3. **Given** la misma pregunta repetida (con otras mayúsculas o espacios), **When** se hace dentro de 24 h, **Then** se responde desde la caché sin llamar al LLM.
4. **Given** un estudiante no inscrito, con el acceso gratuito vencido, un docente o la Dirección, **When** pregunta, **Then** 403 sin streaming.
5. **Given** una clase sin transcripción, **When** se pregunta, **Then** 409 "el asistente aún no está disponible para esta clase".
6. **Given** una pregunta vacía o muy larga (> 500 caracteres), **When** se envía, **Then** 400.

### User Story 2 - Límite de uso y resiliencia (Priority: P1)

El estudiante puede enviar hasta 20 mensajes por hora. Si el proveedor de IA falla, el panel muestra un aviso y la clase sigue funcionando.

**Acceptance Scenarios**:

1. **Given** 20 mensajes en la última hora, **When** envía el 21.º, **Then** 429 con `Retry-After` y un mensaje claro.
2. **Given** que el LLM falla o tarda más de 20 s, **When** pregunta, **Then** el flujo termina con un evento `error` en español, no se cachea y los demás servicios siguen respondiendo.
3. **Given** 5 fallos seguidos del LLM, **When** llegan más preguntas, **Then** el interruptor responde de inmediato con el aviso durante 30 s sin esperar al proveedor, y luego vuelve a probar.

### User Story 3 - Ingerir la transcripción de una clase (Priority: P2)

Cuando un video queda listo en Cloudflare Stream, el sistema obtiene sus subtítulos, los divide en fragmentos de ~60 s con su minuto de inicio y fin, calcula sus embeddings y los guarda para buscar por similitud.

**Acceptance Scenarios**:

1. **Given** un webhook de Stream válido, **When** llega, **Then** se ingiere la transcripción de la clase asociada al video.
2. **Given** el mismo VTT ya ingerido, **When** se repite, **Then** no se duplica ni se recalcula (idempotente por hash).
3. **Given** un VTT distinto (el docente reemplazó el video), **When** se ingiere, **Then** reemplaza los fragmentos anteriores de esa clase.
4. **Given** un webhook con firma inválida, **When** llega, **Then** 401 y no se ingiere nada.
5. **Given** subtítulos aún no generados, **When** se pide, **Then** queda como pendiente y se reintenta (el webhook siguiente o el endpoint interno).

## Requirements _(mandatory)_

- **FR-001**: El sistema MUST responder preguntas solo a estudiantes con acceso vigente al curso de la clase, en streaming (SSE) y en español.
- **FR-002**: El sistema MUST recuperar los 5 fragmentos más cercanos **de la clase consultada** (búsqueda vectorial filtrada por clase) y construir el prompt con la instrucción de responder solo con ellos, citar `[mm:ss]` y decir si no se trató.
- **FR-003**: Sin fragmentos suficientemente similares, el sistema MUST responder "no se trató" sin llamar al LLM.
- **FR-004**: El sistema MUST limitar a 20 mensajes por hora por estudiante (429 + `Retry-After`).
- **FR-005**: El sistema MUST cachear respuestas completas por 24 h y no cachear errores ni respaldos.
- **FR-006**: El sistema MUST usar un tiempo máximo de 20 s y un interruptor de circuito hacia el LLM, y degradar con aviso en español sin afectar otros servicios.
- **FR-007**: El sistema MUST ingerir transcripciones (VTT) fragmentadas en ~60 s con embeddings de 384 dimensiones e índice vectorial, de forma idempotente por hash y autenticada (webhook firmado o token de servicio).
- **FR-008**: El LLM, los embeddings y los subtítulos MUST ir detrás de puertos con adaptador real configurable por variables de entorno y adaptador falso; sin credenciales en el repositorio.
- **FR-009**: Las preguntas y respuestas MUST guardarse por estudiante y clase; el contenido de la clase y de otros estudiantes nunca debe filtrarse entre clases (cada búsqueda filtra por `lesson_id`).
- **FR-010**: Mensajes en español, `openapi.yaml`, `GET /health`, sin estado en la instancia.

## Success Criteria _(mandatory)_

- **SC-001**: El primer texto de una respuesta llega en menos de 3 s (sin contar el tiempo del proveedor externo) y las respuestas de caché en menos de 300 ms.
- **SC-002**: Ningún estudiante envía más de 20 mensajes por hora, incluso con peticiones concurrentes.
- **SC-003**: Con el proveedor de IA caído, el 100 % de las demás rutas del sistema responden con normalidad y el panel muestra el aviso en menos de 21 s (menos de 1 s con el interruptor abierto).
- **SC-004**: El 100 % de las respuestas con fragmentos incluye las citas estructuradas; ninguna búsqueda devuelve fragmentos de otra clase.
- **SC-005**: Reingerir el mismo VTT no cambia ningún dato.

## Assumptions

- El panel y las citas clicables son de la spec 009; aquí solo la API y el contrato SSE.
- Cloudflare Stream genera los subtítulos (idioma `es` preferido, o el primero disponible).

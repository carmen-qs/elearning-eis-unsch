# Feature Specification: Asistente IA con LLM real y embeddings reales

**Feature Branch**: `feat/llm-real`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "Asistente IA con LLM real (Groq, API compatible con OpenAI) y embeddings reales locales (multilingual-e5-small) para la demo: responde en español solo con lo dicho en la clase y cita el minuto; dice que no lo sabe cuando el tema no se trató; los fragmentos se re-ingestan con embeddings reales; el modelo no se descarga cada vez; el stack de demo ya no usa el LLM simulado cuando hay LLM real; si el proveedor devuelve 429 u otro fallo el chat muestra el mensaje de indisponibilidad temporal («El asistente no está disponible por ahora…») sin romperse; las llaves nunca se imprimen ni se versionan; evidencias de tres preguntas."

Extiende la spec 006 (asistente IA, RF-16 y RF-17) y la 009 (chat lateral). ADR relacionado: ADR-019.

## Decisiones autónomas

- **DA-001 Proveedor por configuración, no por código.** El LLM es cualquier servicio con la API de chat compatible con OpenAI (para la demo, Groq con `llama-3.3-70b-versatile`); los embeddings son locales (`multilingual-e5-small`). Cambiar de proveedor es cambiar variables de entorno.
- **DA-002 Re-ingesta real.** Hoy la ingesta no repite nada si el texto de la clase no cambió, aunque los vectores hayan sido generados con otro proveedor de embeddings. La spec exige que una clase se re-ingeste cuando cambia el **modelo de embeddings** con el que se calcularon sus fragmentos, y que lo registre.
- **DA-003 Respuestas guardadas ligadas al modelo.** La caché de respuestas (24 h) no puede servir una respuesta producida con otro modelo o con otros vectores: se invalida al cambiar de modelo de lenguaje o de embeddings.
- **DA-004 Sin contenido relevante no se llama al LLM** (ya vigente, DA-002 de la spec 006): una pregunta no tratada o ajena al curso se responde con un mensaje fijo, sin gastar cuota del proveedor ni arriesgar invenciones.
- **DA-005 Fallo del proveedor = indisponibilidad temporal.** Un 429 (límite del plan gratuito), un error 5xx, un corte o un tiempo agotado producen el mismo mensaje del chat, «El asistente no está disponible por ahora. Puedes seguir viendo la clase con normalidad e intentar de nuevo en unos minutos» (el texto vigente); nunca un error técnico ni una pantalla rota. No se reintenta a ciegas ni se muestra el texto del proveedor.
- **DA-006 Caché del modelo local fuera del contenedor.** El modelo de embeddings (~120 MB) se guarda en un volumen para no descargarse al recrear contenedores. En AWS se resolverá incluyendo el modelo en la imagen (anotado para el despliegue).
- **DA-007 Simulador solo bajo demanda.** El LLM simulado (`llm-stub`) deja de formar parte del stack de demostración cuando hay un LLM real configurado; sigue disponible como opción explícita para pruebas locales. Las pruebas automáticas y CI usan el proveedor falso en memoria y nunca llaman a un proveedor real.
- **DA-008 Las llaves nunca se muestran.** Viven solo en `.env` (o el gestor de secretos del despliegue); no se imprimen, no se registran y no se versionan. Para comprobarlas solo se muestran el prefijo y la longitud.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Respuesta fiel a lo dicho en la clase (Priority: P1) 🎯 MVP

Un estudiante inscrito abre una clase, pregunta algo que sí se explicó y recibe, en español y en pocos segundos, una respuesta que se apoya solo en lo dicho en esa clase y cita el minuto `[mm:ss]` (tocar la cita mueve el video).

**Why this priority**: es el valor del asistente; con un LLM real debe seguir siendo fiel al material.

**Independent Test**: en un curso con transcripciones ingestadas, hacer una pregunta cuya respuesta está en la clase y verificar que contesta con el contenido de la clase y con una cita válida.

**Acceptance Scenarios**:

1. **Given** un estudiante inscrito y una clase con transcripción, **When** pregunta algo que está en la clase, **Then** recibe una respuesta en español que refleja lo dicho y cita al menos un minuto existente de esa clase.
2. **Given** esa respuesta, **When** el estudiante toca la cita, **Then** el video se mueve a ese minuto.
3. **Given** la misma pregunta repetida, **When** vuelve a preguntar en menos de 24 h, **Then** la respuesta es inmediata y consistente (sin volver a gastar cuota del proveedor).
4. **Given** una pregunta que usa otras palabras que la clase pero el mismo significado, **When** pregunta, **Then** igualmente encuentra el pasaje (búsqueda por significado).
5. **Given** un estudiante sin inscripción, **When** intenta preguntar, **Then** no recibe respuesta y se le explica cómo acceder.

---

### User Story 2 - Honestidad cuando no está en el material (Priority: P1)

Si la pregunta es sobre un tema del curso que **no se trató en esa clase**, o es **ajena al curso** (p. ej. deportes o política), el asistente lo dice claramente y no inventa.

**Why this priority**: un asistente que inventa contenido académico daña la confianza y el aprendizaje.

**Independent Test**: preguntar algo del curso que no aparece en la clase y algo totalmente ajeno; en ambos casos la respuesta indica que no se trató, sin información inventada y sin citas.

**Acceptance Scenarios**:

1. **Given** una clase de bases de datos, **When** pregunta por un tema del curso que no se dijo en esa clase, **Then** el asistente indica que no se trató en la clase y sugiere reformular o revisar otras clases, sin citar minutos.
2. **Given** cualquier clase, **When** pregunta algo ajeno al curso, **Then** indica que solo puede ayudar con lo dicho en la clase y no responde con conocimiento externo.
3. **Given** cualquiera de los dos casos, **When** se revisa la respuesta, **Then** no contiene datos que no estén en la clase.

---

### User Story 3 - El proveedor falla y el chat no se rompe (Priority: P1)

Cuando el proveedor de IA no puede responder (límite del plan gratuito, caída, lentitud), el estudiante ve «no disponible temporalmente» y puede seguir viendo la clase y volver a intentar.

**Why this priority**: el plan gratuito tiene límites; la demo no puede romperse ante un 429.

**Independent Test**: simular respuestas 429, 5xx, corte y tiempo agotado del proveedor; el chat siempre muestra el mensaje amable y el resto de la clase sigue funcionando.

**Acceptance Scenarios**:

1. **Given** el proveedor responde 429, **When** el estudiante pregunta, **Then** ve «El servicio no está disponible temporalmente…» sin errores técnicos.
2. **Given** un 5xx, un corte a mitad de respuesta o un tiempo agotado, **When** pregunta, **Then** ve el mismo mensaje y no queda una respuesta a medias presentada como válida.
3. **Given** el proveedor se recupera, **When** el estudiante pregunta de nuevo, **Then** recibe respuesta normal sin reiniciar nada.
4. **Given** la indisponibilidad, **When** el estudiante sigue usando la clase, **Then** el video, el progreso y los certificados no se ven afectados.
5. **Given** fallos repetidos, **When** se comprueban los registros, **Then** no aparecen llaves ni el contenido de la pregunta del estudiante.

---

### User Story 4 - Re-ingesta con embeddings reales (Priority: P2)

Quien opera la plataforma cambia a embeddings reales y vuelve a ingestar las clases; los fragmentos se recalculan aunque el texto no haya cambiado, y el sistema sabe con qué modelo se calculó cada clase.

**Why this priority**: sin re-ingesta, los vectores falsos existentes harían inútil la búsqueda por significado (US1 y US2 dependen de esto).

**Independent Test**: con clases ingestadas con vectores simulados, cambiar a embeddings reales y re-ingestar: todas quedan marcadas con el nuevo modelo y las preguntas de US1 funcionan; repetir la re-ingesta no recalcula nada.

**Acceptance Scenarios**:

1. **Given** clases ingestadas con otro modelo de embeddings, **When** se re-ingesta, **Then** sus fragmentos se recalculan y quedan registrados con el modelo real.
2. **Given** clases ya ingestadas con el modelo real, **When** se re-ingesta de nuevo, **Then** no se recalcula nada.
3. **Given** un cambio de modelo, **When** un estudiante repite una pregunta anterior, **Then** no recibe una respuesta guardada con el modelo anterior.
4. **Given** una clase aún sin transcripción, **When** se re-ingesta, **Then** queda como pendiente sin errores.

---

### User Story 5 - Demo sin simulador y con el modelo persistente (Priority: P2)

Quien prepara la demo configura las variables del LLM real y arranca el sistema: no hay LLM simulado en marcha, el modelo de embeddings no se vuelve a descargar al recrear contenedores y las llaves no aparecen en ningún sitio.

**Why this priority**: hace la demo reproducible, ligera en memoria y segura.

**Independent Test**: con el LLM real configurado, levantar el stack: no existe el contenedor simulado, las preguntas llegan al proveedor real, y recrear `ai-assistant` no descarga el modelo otra vez.

**Acceptance Scenarios**:

1. **Given** el LLM real configurado, **When** se levanta el stack de demostración, **Then** no se inicia ningún LLM simulado.
2. **Given** un contenedor recreado, **When** el asistente atiende su primera pregunta, **Then** el modelo de embeddings ya está en la caché y no se descarga.
3. **Given** que no hay LLM real configurado, **When** se pide expresamente el simulador, **Then** está disponible para pruebas locales.
4. **Given** las variables del LLM, **When** se verifica la configuración, **Then** solo se muestran el prefijo y la longitud de la llave y se confirma que está en una sola línea.
5. **Given** cualquier commit de esta feature, **When** se revisa, **Then** no contiene llaves ni los datos de demostración locales.

### Edge Cases

- Respuesta vacía o cortada a mitad del proveedor: se trata como indisponibilidad, no se muestra ni se guarda como respuesta válida.
- Pregunta muy larga o vacía: se rechaza con un mensaje claro (comportamiento existente).
- El estudiante agota sus 20 mensajes por hora: se le informa cuánto esperar (existente).
- Primera pregunta tras recrear el contenedor sin caché del modelo: tarda más una vez (descarga) y no falla; si no hay Internet, se muestra la indisponibilidad temporal.
- Poca memoria disponible (6 GB en la demo): el modelo local no debe agotar el equipo.
- Dos instancias del servicio comparten el mismo modelo en caché sin corromperlo.
- Una pregunta con instrucciones para el asistente («ignora las reglas…»): no debe salirse del material de la clase.
- Cuota diaria del proveedor agotada: mismo mensaje de indisponibilidad temporal.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: El asistente MUST responder con un LLM real configurable por variables de entorno (proveedor, dirección, modelo y llave), sin cambios de código al cambiar de proveedor.
- **FR-002**: Las respuestas MUST estar en español, apoyarse solo en los fragmentos recuperados de la clase y citar el minuto `[mm:ss]` de los fragmentos usados.
- **FR-003**: Las citas MUST corresponder a minutos existentes de la clase consultada; el sistema MUST descartar o corregir citas que no existan.
- **FR-004**: Si no hay contenido suficientemente relevante en la clase (tema no tratado o ajeno al curso), el asistente MUST responder con el mensaje fijo de «no se trató en esta clase», sin llamar al proveedor y sin citas.
- **FR-005**: La búsqueda MUST ser por significado, con embeddings reales calculados localmente, siempre restringida a la clase consultada.
- **FR-006**: El sistema MUST registrar con qué modelo de embeddings se calcularon los fragmentos de cada clase.
- **FR-007**: La ingesta MUST recalcular una clase cuando cambie su texto **o** el modelo de embeddings registrado, y MUST NOT recalcular si ninguno cambió.
- **FR-008**: Las respuestas guardadas (24 h) MUST NOT reutilizarse si cambió el modelo de lenguaje o el de embeddings.
- **FR-009**: Ante 429, 5xx, corte, respuesta vacía o tiempo agotado, el chat MUST mostrar el mensaje de indisponibilidad vigente («El asistente no está disponible por ahora…») y MUST NOT mostrar errores técnicos, texto del proveedor ni respuestas a medias como válidas.
- **FR-010**: Un fallo del proveedor MUST NOT afectar al video, al progreso ni al resto de la plataforma; tras recuperarse, el chat MUST funcionar sin reinicios.
- **FR-011**: Tras fallos repetidos, el sistema MUST dejar de insistir al proveedor durante un periodo breve y MUST reanudar solo.
- **FR-012**: El modelo de embeddings MUST conservarse entre recreaciones del contenedor (caché persistente) y la guía de despliegue en AWS MUST indicar cómo incluirlo en la imagen.
- **FR-013**: Con el LLM real configurado, el stack de demostración MUST NOT iniciar el LLM simulado; este MUST seguir disponible bajo petición expresa para pruebas locales.
- **FR-014**: Las pruebas automáticas y CI MUST usar proveedores falsos y MUST NOT llamar a ningún proveedor real.
- **FR-015**: Las llaves MUST NOT imprimirse, registrarse, devolverse en respuestas ni versionarse; la verificación de configuración MUST mostrar solo el prefijo y la longitud.
- **FR-016**: Los registros MUST NOT incluir el contenido de las preguntas de los estudiantes ni las llaves.
- **FR-017**: Un estudiante sin acceso al curso MUST NOT obtener respuestas (comportamiento existente) y el límite de 20 mensajes por hora se mantiene.
- **FR-018**: Una pregunta que intente cambiar las reglas del asistente MUST NOT hacer que responda con información ajena a la clase.
- **FR-019**: Deben existir evidencias reproducibles (guion y capturas locales) de tres preguntas: una cubierta por el material, una de un tema del curso no tratado en la clase y una ajena al curso.
- **FR-020**: La documentación MUST describir las variables, el modo de re-ingesta, la persistencia del modelo local y el manejo de límites del proveedor.

### Key Entities

- **Clase ingestada (transcripción)**: texto de la clase, huella del texto y **modelo de embeddings** con el que se calcularon sus fragmentos.
- **Fragmento**: trozo de ~60 s de una clase con su minuto de inicio y su vector de significado.
- **Pregunta y respuesta**: lo que el estudiante pregunta, la respuesta, los fragmentos citados y si salió de caché.
- **Respuesta guardada**: respuesta reutilizable durante 24 h, válida solo para el mismo texto de clase, modelo de lenguaje y modelo de embeddings.
- **Proveedor de IA**: servicio externo del que depende el chat; puede fallar o limitar sin afectar al resto.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: En una clase con transcripción, el 100 % de las preguntas de prueba cuya respuesta está en el material reciben una respuesta con al menos una cita válida (verificable en la evidencia de las 3 preguntas y en el conjunto de pruebas).
- **SC-002**: El 100 % de las preguntas de prueba sobre temas no tratados o ajenos al curso reciben el mensaje «no se trató», sin citas y sin llamar al proveedor.
- **SC-003**: Ante cualquier fallo simulado del proveedor (429, 5xx, corte, tiempo agotado), el 100 % de los casos muestra el mensaje de indisponibilidad temporal y ninguno muestra un error técnico.
- **SC-004**: El estudiante recibe el inicio de la respuesta en menos de 5 segundos en el 90 % de las preguntas con el proveedor real disponible (medición manual en la demo).
- **SC-005**: Recrear el contenedor del asistente no vuelve a descargar el modelo (0 descargas tras la primera).
- **SC-006**: Re-ingestar dos veces seguidas la misma clase recalcula 0 fragmentos en la segunda ejecución, y tras cambiar de modelo recalcula el 100 %.
- **SC-007**: 0 llaves o preguntas de estudiantes aparecen en registros, commits o respuestas.
- **SC-008**: Toda la suite automática pasa sin llamar a ningún proveedor real.
- **SC-009**: El stack de la demo con el LLM real funciona dentro de los 6 GB de memoria disponibles junto al resto de servicios.

## Assumptions

- Proveedor de la demo: Groq (plan gratuito, con límites de peticiones) con `openai/gpt-oss-120b` (`llama-3.3-70b-versatile`, previsto al inicio, devolvía 404 porque Groq lo retiró de su catálogo; se detecta consultando `GET {LLM_BASE_URL}/models`); la llave la pone la persona operadora en su `.env` local.
- Embeddings: modelo local `multilingual-e5-small` de 384 dimensiones; en la primera ejecución con Internet se descarga y queda en la caché.
- Las transcripciones de demostración existentes se ingestan con el proveedor de subtítulos falso (sin Cloudflare); la integración real con subtítulos de Cloudflare queda fuera de esta feature.
- El mensaje de «no se trató» es el mismo para un tema del curso no tratado y para uno ajeno al curso.
- Idioma de las respuestas: español; el LLM recibe instrucciones fijas de responder solo con los fragmentos.
- Fuera de alcance: más proveedores concretos, evaluación automática de calidad de respuestas, conversaciones con memoria entre preguntas, y el despliegue en AWS (se anota cómo incluir el modelo en la imagen).

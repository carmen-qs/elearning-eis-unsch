# Feature Specification: Video propio en S3 + CloudFront

**Feature Branch**: `015-video-s3-cloudfront`

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "No usaré Cloudflare Stream. Los videos irán en AWS con S3 + CloudFront (nivel gratuito), reales y protegidos. Nuevo adaptador del puerto de video (el de Stream queda como opción, no obligatorio en producción). Subida real desde el panel docente: el navegador sube directo a S3 con URL prefirmada (multipart si el archivo es grande), validando tipo (mp4/webm), tamaño y duración máximos. Bucket privado y CloudFront con Origin Access Control; reproducción con URLs firmadas de corta duración, solo para alumnos matriculados (o el docente/Dirección); la llave privada de firma en SSM, nunca en el repo ni impresa. Subtítulos para el asistente con Whisper vía Groq en segundo plano (outbox/worker), .vtt en el reproductor y en el RAG con los minutos correctos; si la transcripción falla, el video se ve igual y se reintenta. En local igual de real con MinIO en docker compose. Terraform: bucket, CloudFront, OAC, key group, permisos mínimos, CORS solo para elearning.kawsayyuyay.site, etiquetas; costo y borrado con destruir. Pruebas unitarias, integración con MinIO y e2e subir → procesar → reproducir → preguntar al asistente; ADR-024. Cursos demo con IDs falsos de Stream: marcarlos sin video hasta subir videos reales."

Fuente: specs 004 (reproducción y progreso), 006 y 012 (asistente IA), 010 (panel docente) y 013 (despliegue en AWS).
Reemplaza a Cloudflare Stream como proveedor de video **obligatorio** del despliegue de la spec 013. La spec 013
queda pausada antes de cargar secretos (entorno creado y apagado) hasta que esta spec esté lista.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - La docente sube el video de una clase desde su panel (Priority: P1)

La docente abre una clase de su curso en el panel, elige un archivo de video de su computadora y lo sube. Ve el
avance de la subida, puede cancelarla, y si la conexión se corta puede reintentar sin empezar desde cero cuando el
archivo es grande. Al terminar, la clase muestra el estado del video («procesando» y luego «listo») y el estado de los
subtítulos. Si el archivo no es un video permitido, es demasiado grande o demasiado largo, se le explica el motivo en
español antes de subir nada (o en cuanto el sistema lo detecta).

**Why this priority**: sin videos reales no hay plataforma; hoy los cursos usan identificadores de prueba que no se
pueden reproducir en la nube.

**Independent Test**: en el panel docente, subir un video MP4 corto a una clase; la clase queda con video «listo» y
el archivo no es accesible públicamente sin firma.

**Acceptance Scenarios**:

1. **Given** una docente dueña de un curso en borrador o en revisión, **When** sube un MP4 o WebM válido a una clase,
   **Then** ve el porcentaje de avance y, al terminar, la clase pasa a «procesando» y después a «listo» con su duración.
2. **Given** un archivo de otro tipo (por ejemplo `.mov` o `.pdf`), **When** la docente lo elige, **Then** se rechaza
   sin subirlo con el mensaje «Solo se aceptan videos MP4 o WebM».
3. **Given** un archivo de más de 2 GB o de más de 60 minutos, **When** la docente lo elige, **Then** se rechaza sin
   subirlo e indica el límite superado.
4. **Given** un archivo que dice ser MP4 pero no lo es, o cuya duración real supera el límite, **When** termina la
   subida, **Then** el sistema lo detecta al procesarlo, borra el archivo y la clase muestra «Video rechazado» con el
   motivo; el video anterior de la clase, si lo había, sigue vigente.
5. **Given** una subida grande en curso, **When** se corta la red y la docente pulsa «Reintentar», **Then** la subida
   continúa con las partes que faltan, sin volver a enviar las ya completadas.
6. **Given** una clase con video «listo», **When** la docente sube otro, **Then** el nuevo reemplaza al anterior solo
   cuando queda «listo»; mientras tanto los alumnos siguen viendo el anterior.
7. **Given** otra persona docente que no es dueña del curso (o un alumno), **When** intenta pedir una subida para esa
   clase, **Then** recibe «No tienes permiso» y no se genera ningún permiso de subida.

---

### User Story 2 - El alumno matriculado ve el video protegido (Priority: P1)

El alumno con acceso vigente al curso abre una clase y el video se reproduce, con avance, retoma y progreso como
hasta ahora. El enlace del video caduca pronto: copiarlo y compartirlo no sirve a otra persona pasado ese tiempo.
Quien no está matriculado no obtiene enlace. La docente dueña y la Dirección también pueden ver los videos (para
revisar el curso) sin estar matriculadas.

**Why this priority**: es el valor principal para el alumno y la protección del contenido pagado.

**Independent Test**: con un alumno matriculado, la clase reproduce; con una cuenta no matriculada, la plataforma no
entrega enlace; un enlace vencido ya no descarga el video.

**Acceptance Scenarios**:

1. **Given** un alumno con inscripción vigente, **When** abre una clase con video «listo», **Then** el video empieza
   a reproducirse en menos de 3 s en una conexión de 10 Mbps y puede adelantar a cualquier minuto.
2. **Given** un alumno sin inscripción, **When** pide reproducir una clase de pago, **Then** recibe «No tienes acceso a
   este curso» y no obtiene ningún enlace al video.
3. **Given** un enlace de reproducción emitido, **When** pasa su vigencia (15 minutos), **Then** el enlace deja de
   funcionar; **And** el reproductor de un alumno que sigue viendo pide uno nuevo antes de que venza, sin cortar el
   video ni perder la posición.
4. **Given** el archivo del video, **When** alguien intenta descargarlo directamente del almacenamiento sin firma,
   **Then** se le niega el acceso.
5. **Given** la docente dueña o la Dirección, **When** abren una clase del curso desde su panel, **Then** pueden ver el
   video aunque no estén matriculadas.
6. **Given** una clase sin video («sin video» o «procesando»), **When** el alumno la abre, **Then** ve el mensaje «Esta
   clase aún no tiene video» (o «El video se está procesando») en lugar del reproductor, y el resto de la página
   (temario, asistente si hay transcripción) funciona.
7. **Given** un curso **en revisión** (aún no publicado), **When** la Dirección abre su pantalla de revisión, **Then**
   puede reproducir el video de cada clase con la misma URL firmada de corta vigencia y el mismo control de acceso
   (solo la Dirección; un alumno, otra docente o un visitante no obtienen enlace), antes de aprobar o rechazar.
   _(Agregado el 2026-12-10 a pedido de la estudiante.)_

---

### User Story 3 - Subtítulos automáticos que alimentan al asistente (Priority: P2)

Después de subir un video, el sistema genera en segundo plano la transcripción en español con marcas de tiempo. El
alumno puede activar los subtítulos en el reproductor, y el asistente de la clase responde con citas al minuto
correcto del video nuevo. Si la transcripción falla o el proveedor gratuito llegó a su límite, el video igual se ve y
la transcripción se reintenta sola más tarde.

**Why this priority**: el asistente por clase es diferencial de la plataforma, pero el video debe verse aunque falle.

**Independent Test**: subir un video con voz; en pocos minutos aparecen subtítulos en el reproductor y el asistente
cita el minuto donde se dice algo concreto.

**Acceptance Scenarios**:

1. **Given** un video «listo», **When** termina la transcripción, **Then** la clase tiene subtítulos en español que el
   alumno puede activar, y el asistente responde preguntas de esa clase con citas «▶ mm:ss» que llevan al minuto donde
   se dijo (tolerancia ±5 s).
2. **Given** que el proveedor de transcripción falla o devuelve error de límite, **When** se intenta transcribir,
   **Then** el video sigue «listo» y visible, la clase muestra «Subtítulos pendientes», y se reintenta con espera
   creciente (hasta 6 intentos en 24 h); tras el último fallo queda «Subtítulos fallidos» y la docente puede pulsar
   «Reintentar subtítulos».
3. **Given** un video de 60 minutos, **When** se transcribe, **Then** la transcripción cubre todo el video con los
   minutos correctos aunque el proveedor solo acepte archivos pequeños (se procesa por partes).
4. **Given** que la docente reemplaza el video de una clase, **When** el nuevo queda «listo», **Then** los subtítulos y
   el conocimiento del asistente de esa clase se regeneran para el video nuevo; el asistente no cita minutos del video
   anterior.
5. **Given** un video sin voz, **When** se transcribe, **Then** la clase queda con subtítulos vacíos y el asistente
   responde «ese tema no se trató en esta clase» a preguntas sobre ella.

---

### User Story 4 - Desarrollo local igual de real (Priority: P2)

Quien desarrolla levanta la plataforma en su computadora y puede subir, procesar y reproducir videos reales sin
cuenta en la nube, con un almacenamiento compatible en un contenedor local. Las pruebas automáticas cubren el flujo
completo subir → procesar → reproducir → preguntar al asistente.

**Why this priority**: permite desarrollar y probar sin gastar en AWS ni depender de internet (salvo la transcripción
real, que tiene un modo falso para pruebas).

**Independent Test**: con la pila local levantada, subir un video desde el panel docente y verlo como alumno.

**Acceptance Scenarios**:

1. **Given** la pila local levantada, **When** la docente sube un video y el alumno lo abre, **Then** se reproduce con
   un enlace firmado de vigencia corta servido por el almacenamiento local.
2. **Given** las pruebas e2e, **When** se ejecutan, **Then** cubren subir → procesar → reproducir → preguntar al
   asistente con un transcriptor falso determinista, sin llamar a servicios externos.
3. **Given** el almacenamiento local, **When** se intenta leer un video sin firma, **Then** se niega el acceso, igual
   que en la nube.

---

### User Story 5 - Infraestructura del video en la nube, barata y borrable (Priority: P2)

La estudiante crea con un comando el almacenamiento privado y la distribución de video en AWS dentro del entorno de
la spec 013, con su costo estimado antes de crearlo, y todo se borra con el comando de destrucción.

**Why this priority**: es el requisito para desplegar en la nube; sin él, 013 no puede continuar.

**Independent Test**: el plan muestra los recursos nuevos con las etiquetas obligatorias; tras crearlos, un objeto
del bucket no se puede leer sin firma; `destruir` los elimina.

**Acceptance Scenarios**:

1. **Given** el entorno de 013, **When** se crea la parte de video, **Then** el almacenamiento no tiene acceso público,
   solo la distribución puede leerlo, y solo el dominio de la plataforma puede subir desde el navegador.
2. **Given** la estimación de costo, **When** se muestra antes de crear, **Then** indica el costo mensual con el uso de
   la demo (≤ 20 GB de video y ≤ 200 GB servidos al mes) y si queda dentro del nivel gratuito.
3. **Given** el entorno con videos subidos, **When** se ejecuta `destruir`, **Then** se borran también el almacenamiento
   (con sus videos), la distribución y la llave de firma.
4. **Given** el entorno apagado, **When** se consulta el costo diario, **Then** la parte de video suma a lo sumo unos
   céntimos al día (solo almacenamiento).

---

### User Story 6 - Cursos demo sin video falso (Priority: P3)

Las clases de los cursos demo que apuntan a videos de prueba de Stream (que no existen) quedan marcadas «sin video».
El catálogo, las compras, el progreso y los certificados siguen funcionando; la docente demo reemplaza los videos
subiendo archivos reales desde el panel cuando quiera.

**Why this priority**: evita reproductores rotos en la demo, pero no bloquea el resto.

**Independent Test**: tras la migración, ninguna clase apunta a un video falso; los alumnos ven «Esta clase aún no
tiene video»; al subir uno real, la clase pasa a «listo».

**Acceptance Scenarios**:

1. **Given** clases con identificadores de video de prueba, **When** se aplica la migración, **Then** quedan «sin
   video», se conservan su título, orden y duración declarada, y sus transcripciones de prueba se borran del asistente.
2. **Given** un curso publicado con clases «sin video», **When** un alumno lo compra o ya lo tenía, **Then** puede
   navegar el temario y marcar la clase como vista manualmente para que su progreso y certificado no se bloqueen.
3. **Given** un curso con clases «sin video», **When** la docente lo envía a revisión, **Then** el panel le avisa
   cuántas clases no tienen video (sin impedir el envío) y la Dirección ve ese número al revisarlo.

---

### Edge Cases

- La docente cierra la pestaña a mitad de una subida grande: las partes subidas se descartan solas a las 24 h si
  no se completa (no quedan archivos huérfanos cobrando almacenamiento).
- Dos subidas simultáneas a la misma clase: gana la última que se completa; la otra se descarta.
- El archivo tiene la extensión correcta pero un códec que el navegador no reproduce (por ejemplo H.265): se rechaza al
  procesar con «Formato de video no compatible: usa MP4 (H.264 + AAC) o WebM (VP9/AV1 + Opus)».
- Se agota la cuota diaria gratuita de transcripción: los trabajos esperan al día siguiente sin perderse y sin
  saturar al proveedor (máximo 1 transcripción a la vez).
- Un alumno pierde el acceso (inscripción vencida) mientras ve un video: el enlace vigente funciona hasta vencer
  (≤ 15 min) y no se renueva.
- La llave de firma se rota: los enlaces emitidos con la anterior dejan de valer como máximo al vencer; los nuevos usan
  la nueva llave sin cortar el servicio.
- Se borra un curso o una clase: sus videos y subtítulos se eliminan del almacenamiento.
- Video muy corto (menos de 10 s): se acepta; la transcripción cuenta como mínimo 10 s de cuota.

## Requirements _(mandatory)_

### Functional Requirements

**Subida**

- **FR-001**: La docente dueña de un curso (o la Dirección) MUST poder subir un video por clase desde el panel; nadie
  más MUST poder obtener permiso de subida.
- **FR-002**: El navegador MUST enviar el archivo directamente al almacenamiento con un permiso de subida temporal
  (≤ 1 h) emitido por la plataforma para esa clase y ese tamaño; los servicios de la plataforma MUST NOT recibir el
  contenido del video.
- **FR-003**: Archivos de más de 100 MB MUST subirse por partes (≥ 10 MB cada una), con avance visible, cancelación y
  reanudación de las partes faltantes.
- **FR-004**: Antes de subir, el navegador MUST validar tipo (MP4 o WebM), tamaño (≤ 2 GB) y duración (≤ 60 min) con
  mensajes en español; la plataforma MUST volver a validar tipo real, códecs, tamaño y duración al procesar, y MUST
  rechazar y borrar el archivo si no cumple.
- **FR-005**: Cada clase MUST tener un estado de video: `sin video`, `subiendo`, `procesando`, `listo`, `rechazado`;
  y un estado de subtítulos: `pendiente`, `listo`, `fallido`. Ambos MUST verse en el panel docente.
- **FR-006**: Un video nuevo MUST reemplazar al vigente solo al quedar `listo`; el archivo anterior MUST borrarse
  después.
- **FR-007**: Las subidas incompletas MUST descartarse automáticamente a las 24 h.

**Reproducción y protección**

- **FR-008**: El almacenamiento de video MUST ser privado (sin lectura pública); solo la distribución de contenido
  MUST poder leerlo.
- **FR-009**: La plataforma MUST entregar un enlace de reproducción firmado, de 15 min de vigencia, solo a quien tiene
  inscripción vigente en el curso, a la docente dueña o a la Dirección; la verificación de acceso MUST ser la misma
  que hoy (spec 004).
- **FR-010**: El reproductor MUST renovar el enlace antes de vencer sin cortar la reproducción ni perder la posición.
- **FR-011**: El enlace MUST permitir saltar a cualquier minuto (lectura por rangos) sin descargar todo el archivo.
- **FR-012**: La llave privada de firma MUST guardarse solo en el gestor de secretos de la nube (y en `.env` local
  para desarrollo); MUST NOT aparecer en el repositorio, registros, salidas de comandos ni respuestas de la API.
- **FR-013**: El servicio de video MUST implementarse como un adaptador del puerto de reproducción existente; el
  adaptador de Cloudflare Stream MUST seguir disponible como opción, sin ser obligatorio en producción; los adaptadores
  falsos MUST NOT usarse en producción.

**Subtítulos y asistente**

- **FR-014**: Al quedar un video `listo`, la plataforma MUST encolar su transcripción mediante el mecanismo de eventos
  confiable existente (outbox); la transcripción MUST ejecutarse en segundo plano, fuera de la petición del usuario.
- **FR-015**: La transcripción MUST generar subtítulos WebVTT en español con marcas de tiempo absolutas correctas
  aunque el audio se procese por partes; los subtítulos MUST guardarse junto al video, protegidos igual que él.
- **FR-016**: El reproductor MUST ofrecer los subtítulos de la clase cuando estén `listo`.
- **FR-017**: Los subtítulos MUST alimentar la ingesta del asistente (spec 006/012), de modo que sus citas apunten al
  minuto correcto del video vigente; al reemplazar el video, MUST regenerarse.
- **FR-018**: Si la transcripción falla, MUST reintentarse con espera creciente (hasta 6 intentos en 24 h) respetando
  los límites del proveedor; tras agotarlos, MUST quedar `fallido` y la docente MUST poder reintentar a mano. El video
  MUST seguir visible en todo momento.
- **FR-019**: La plataforma MUST procesar como máximo una transcripción a la vez en todo el sistema y respetar la cuota
  del proveedor gratuito (por hora y por día), postergando los trabajos que no quepan.
- **FR-020**: El proveedor de transcripción MUST ser un puerto con adaptador real (Whisper en Groq) y uno falso
  determinista para pruebas; la llave del proveedor MUST tratarse como secreto (FR-012).

**Local y pruebas**

- **FR-021**: La pila local MUST incluir un almacenamiento compatible con el de la nube y una forma de servir videos
  firmados con vigencia corta, para que subir, procesar y reproducir funcionen sin AWS.
- **FR-022**: MUST existir pruebas unitarias de los nuevos casos de uso, pruebas de integración contra el
  almacenamiento local y una prueba e2e de subir → procesar → reproducir → preguntar al asistente.

**Infraestructura en la nube**

- **FR-023**: La infraestructura como código de 013 MUST crear el almacenamiento privado, la distribución con control
  de acceso al origen, el grupo de llaves de firma y los permisos mínimos de las tareas (subir y leer solo bajo los
  prefijos de video; nada de borrar el bucket), con CORS que permita subir solo desde
  `https://elearning.kawsayyuyay.site` y las etiquetas `Project=elearning-eis` y `Environment=demo`.
- **FR-024**: La estimación de costo de 013 MUST incluir la parte de video, y `destruir` MUST borrarla, videos
  incluidos.
- **FR-025**: El despliegue de 013 MUST NOT exigir credenciales de Cloudflare Stream.

**Datos demo**

- **FR-026**: Una migración MUST marcar como `sin video` las clases cuyo identificador de video sea de prueba y borrar
  sus transcripciones de prueba del asistente, conservando el resto del curso.
- **FR-027**: En una clase `sin video`, el alumno MUST poder marcarla como vista manualmente para que el progreso y el
  certificado no se bloqueen; las clases con video siguen las reglas de progreso de la spec 004.
- **FR-028**: Al enviar un curso a revisión, el panel MUST avisar cuántas clases no tienen video `listo` (sin impedir
  el envío), y la revisión de la Dirección MUST mostrar ese número.

**Documentación**

- **FR-029**: MUST existir el ADR-024 que explica el cambio desde Cloudflare Stream: costo, seguridad y el trade-off de
  no tener calidad adaptativa (un solo archivo por clase).

**Revisión de la Dirección** _(agregado el 2026-12-10)_

- **FR-030**: La pantalla de revisión de la Dirección MUST permitir reproducir los videos `listo` de un curso en
  revisión, usando el mismo endpoint de reproducción (URL firmada de 15 min con renovación y subtítulos). El temario de
  un curso no publicado MUST entregarse a progress solo por la API interna y solo para pedidos de la Dirección; para
  cualquier otro rol el curso no publicado sigue respondiendo como inexistente.

### Key Entities _(include if feature involves data)_

- **Video de clase**: archivo vigente de una clase; estado (`sin video`, `subiendo`, `procesando`, `listo`,
  `rechazado`), clave del archivo en el almacenamiento, tipo, tamaño, duración real, fecha de subida, motivo de rechazo.
  Una clase tiene a lo sumo un video vigente y, durante un reemplazo, uno nuevo en proceso.
- **Subida**: permiso temporal para una clase, con su tamaño, tipo, partes y vencimiento; se cierra al completar,
  cancelar o vencer.
- **Subtítulos de clase**: WebVTT de un video concreto; estado (`pendiente`, `listo`, `fallido`), intentos, próximo
  intento y último error (sin datos sensibles).
- **Trabajo de transcripción**: unidad de trabajo en segundo plano asociada a un video; se crea por evento, respeta la
  cuota y se reintenta.
- **Enlace de reproducción**: dirección firmada de vigencia corta para un video (y sus subtítulos); no se guarda.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Una docente sube un video de 500 MB y lo deja «listo» en menos de 10 minutos con una conexión de
  20 Mbps de subida, viendo el avance en todo momento.
- **SC-002**: El 100 % de los intentos de leer un video sin enlace firmado, con enlace vencido o sin inscripción
  vigente se rechazan (comprobado por prueba automática en local y en la nube).
- **SC-003**: El video empieza a reproducirse en menos de 3 s y saltar a un minuto cualquiera tarda menos de 2 s, en
  una conexión de 10 Mbps.
- **SC-004**: Una clase de 30 minutos con voz tiene subtítulos y respuestas del asistente con citas en menos de
  15 minutos tras quedar «listo» (si no se agotó la cuota diaria).
- **SC-005**: El 95 % de las citas del asistente llevan a un punto del video a menos de 5 s de donde se dice lo citado.
- **SC-006**: Con el uso de la demo (≤ 20 GB guardados, ≤ 200 GB servidos al mes), la parte de video cuesta menos de
  US$ 1 al mes.
- **SC-007**: Ninguna llave (firma de video, transcripción) aparece en el repositorio, en registros ni en salidas de
  comandos (comprobado por búsqueda automática).
- **SC-008**: 0 clases de los cursos demo apuntan a videos inexistentes tras la migración.
- **SC-009**: La prueba e2e subir → procesar → reproducir → preguntar al asistente pasa en local sin servicios
  externos.
- **SC-011**: La e2e de la revisión de la Dirección reproduce el video de una clase de un curso en revisión, y la
  misma clase devuelve 403/404 a un alumno y a otra docente.
- **SC-010**: El despliegue de 013 completa la prueba de humo de 6 flujos sin credenciales de Cloudflare Stream.

## Assumptions

- **Límites del proveedor de transcripción (Whisper en Groq, plan gratuito, verificado 2026-12-09 en fuentes de
  terceros; confirmar en la consola de Groq)**: 7 200 s de audio por hora, 28 800 s por día (≈ 8 h de audio al día),
  20 solicitudes por minuto, 2 000 por día y archivos de hasta 25 MB; cada solicitud cuenta mínimo 10 s. Por eso el
  audio se extrae comprimido y se envía por partes. La misma cuenta de Groq ya se usa para el LLM (spec 012).
- **Límites de archivo**: MP4 (H.264 + AAC) o WebM (VP9/AV1 + Opus), ≤ 2 GB y ≤ 60 min por clase. Sin transcodificar:
  se sirve el archivo tal cual (trade-off: sin calidad adaptativa; documentado en ADR-024).
- **Costo**: CloudFront tiene nivel gratuito permanente de 1 TB y 10 millones de peticiones al mes; el almacenamiento
  S3 cuesta ≈ US$ 0,023 por GB al mes (no siempre es gratuito: depende de la antigüedad de la cuenta y sus créditos).
- **Vigencia del enlace**: 15 minutos con renovación automática en el reproductor; equilibrio entre protección y
  continuidad. No hay DRM: un alumno matriculado puede grabar su pantalla (fuera de alcance).
- **Acceso**: misma regla de acceso que la reproducción actual (inscripción vigente) más la docente dueña y la
  Dirección.
- **Clases demo**: se consideran de prueba los identificadores de video con el patrón usado por las semillas
  (`demo…x`); solo existen en la base local (en la nube `migrar` solo siembra categorías). La docente demo subirá
  videos reales cuando quiera; el script de semillas demo deja de asignar identificadores falsos.
- **Fuera de alcance**: transcodificación a varias calidades (HLS adaptativo), DRM, subtítulos en otros idiomas,
  edición de subtítulos por la docente, migración de videos existentes de Stream (no hay videos reales en Stream).
- **Entorno**: el bucket y la distribución viven en la misma cuenta y región que 013 (us-east-1), con el perfil
  `elearning`; la distribución usa su dominio propio de CloudFront (no se publica otro subdominio en la zona
  compartida).

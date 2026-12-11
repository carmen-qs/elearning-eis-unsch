# Feature Specification: Incorporación de docentes

**Feature Branch**: `017-incorporacion-docentes`

**Created**: 2026-12-10

**Status**: Draft

**Input**: User description: "Incorporación de docentes, como en una plataforma real: (a) postulación desde «Enseña en
EIS-UNSCH» con aprobación o rechazo de la Dirección y correo al aprobar; (b) invitación directa por correo con enlace de un
solo uso y vencimiento, reenvío, revocación y quitar el rol; (c) transferencia de cursos entre docentes conservando videos,
subtítulos, alumnos y ventas; todo con auditoría. En local (fase A): 3 docentes demo varones reciben SQL, Redes y Python;
Mg. Rosa Tineo Cisneros ya no participa: sus demás cursos pasan a borrador y su nombre no aparece en ninguna parte
pública. La función «Próximamente» queda en el sistema sin usarse hoy. En AWS (fase B) la base es limpia.
Aprobada con agregados (2026-12-11): un docente nunca publica solo: todo curso nuevo o modificado pasa por la revisión
de la Dirección; quitar el rol no borra cursos ni compras; los nombres de los 3 docentes demo se piden al llegar a esa
tarea."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Postular para enseñar y ser aprobado por la Dirección (Priority: P1)

Una persona con cuenta en la plataforma ve «Enseña en EIS-UNSCH», completa una solicitud (especialidad, presentación,
enlace a su CV o LinkedIn y el curso que propone) y la envía. La Dirección ve las solicitudes pendientes en su panel, revisa
cada una y la aprueba o la rechaza indicando el motivo. Al aprobarla, la cuenta pasa a tener el rol Docente y la persona
recibe un correo que le avisa y la lleva a su panel docente. Al rechazarla, recibe un correo con el motivo.

**Why this priority**: es la vía normal por la que una plataforma real suma docentes y la que más usuarios tocan
(postulantes y Dirección). Sin ella, la única forma de tener docentes es que la Dirección cambie roles a mano.

**Independent Test**: con una cuenta de alumno se envía una solicitud; con la cuenta de la Dirección se aprueba; la cuenta
del alumno ve el panel docente y en el buzón local llega el correo de aprobación. Otra solicitud rechazada muestra el
motivo al postulante y en el correo.

**Acceptance Scenarios**:

1. **Given** una persona con sesión iniciada y sin rol Docente, **When** abre «Enseña en EIS-UNSCH» y envía una solicitud
   completa, **Then** ve «Recibimos tu solicitud» con su estado «En revisión» y no puede enviar otra mientras esa siga
   pendiente.
2. **Given** una solicitud pendiente, **When** la Dirección la aprueba, **Then** la cuenta obtiene el rol Docente, la
   solicitud queda «Aprobada», la persona recibe un correo de aprobación y en su siguiente navegación ve el panel docente.
3. **Given** una solicitud pendiente, **When** la Dirección la rechaza con un motivo, **Then** la solicitud queda
   «Rechazada», la persona ve el motivo en «Enseña en EIS-UNSCH» y lo recibe por correo.
4. **Given** una solicitud rechazada, **When** pasan 30 días desde el rechazo, **Then** la persona puede enviar una nueva
   solicitud; antes de ese plazo ve cuándo podrá volver a postular.
5. **Given** una persona sin sesión, **When** abre «Enseña en EIS-UNSCH», **Then** ve la explicación del programa y se le
   pide ingresar o registrarse para postular.
6. **Given** un alumno o un docente, **When** intenta ver o resolver solicitudes ajenas, **Then** la plataforma se lo
   impide.

---

### User Story 2 - Invitar directamente a un docente (Priority: P1)

La Dirección invita a una persona escribiendo su nombre y correo. La persona recibe un correo con un enlace de un solo uso
que vence. Al abrirlo, si no tiene cuenta, crea su contraseña y queda registrada como Docente con el correo ya verificado;
si ya tiene cuenta con ese correo, ingresa y su cuenta pasa a Docente. La Dirección ve el estado de cada invitación
(pendiente, aceptada, vencida, revocada) y puede reenviarla o revocarla. También puede quitar el rol Docente a una cuenta.

**Why this priority**: es como la Dirección incorpora a docentes que ya conoce (como los de la fase A) sin pedirles que
postulen, y es la base para administrar el ciclo de vida del rol.

**Independent Test**: la Dirección invita a un correo nuevo; en el buzón local llega el enlace; al abrirlo se crea la
contraseña y la cuenta entra al panel docente. Un segundo uso del mismo enlace se rechaza. Una invitación revocada o
vencida muestra un mensaje claro y no da acceso.

**Acceptance Scenarios**:

1. **Given** la Dirección en su panel, **When** invita a «nombre + correo», **Then** se envía un correo con un enlace
   personal y la invitación aparece «Pendiente» con su fecha de vencimiento.
2. **Given** un enlace de invitación válido para un correo sin cuenta, **When** la persona crea una contraseña que cumple
   la política, **Then** queda una cuenta Docente con correo verificado, con sesión iniciada en el panel docente, y la
   invitación pasa a «Aceptada».
3. **Given** un enlace de invitación válido para un correo que ya tiene cuenta, **When** la persona ingresa con esa cuenta
   y confirma, **Then** su cuenta pasa a Docente y la invitación queda «Aceptada»; no se crea una segunda cuenta.
4. **Given** un enlace ya usado, vencido o revocado, **When** alguien lo abre, **Then** ve un mensaje que explica el
   motivo y que debe pedir una nueva invitación, y no obtiene ningún rol.
5. **Given** una invitación pendiente o vencida, **When** la Dirección la reenvía, **Then** el enlace anterior deja de
   servir, se envía uno nuevo con un vencimiento nuevo y la invitación queda «Pendiente».
6. **Given** una invitación pendiente, **When** la Dirección la revoca, **Then** el enlace deja de servir y la
   invitación queda «Revocada».
7. **Given** una cuenta Docente sin cursos a su nombre fuera de borrador, **When** la Dirección le quita el rol, **Then**
   la cuenta pasa a Alumno, pierde el acceso al panel docente en su siguiente petición y sus borradores quedan ocultos
   pero conservados.
8. **Given** una cuenta Docente con cursos publicados, en revisión o «Próximamente», **When** la Dirección intenta
   quitarle el rol, **Then** se le indica qué cursos debe transferir antes y el rol no cambia.
9. **Given** un correo que ya pertenece a un Docente o que tiene una invitación pendiente, **When** la Dirección lo
   invita, **Then** se le avisa y no se crea una invitación duplicada.

---

### User Story 3 - Transferir un curso a otro docente (Priority: P2)

La Dirección elige un curso y un docente de destino y lo transfiere. El curso conserva todo lo que tiene: clases, videos,
subtítulos, material del asistente, alumnos inscritos con su progreso, certificados, reseñas, ventas e historial. Desde
ese momento el curso muestra en todas partes el nombre del nuevo docente, que lo administra desde su panel; el docente
anterior deja de verlo y de poder editarlo.

**Why this priority**: es necesaria para la fase A (repartir cursos entre los nuevos docentes) y para retirar a un docente
sin perder cursos, pero depende de que ya existan docentes (US1 o US2).

**Independent Test**: se transfiere un curso publicado con alumnos y video a otro docente; el catálogo y la página del
curso muestran el nuevo nombre; un alumno inscrito sigue viendo el curso con su progreso y video; el nuevo docente lo ve
en su panel; el anterior ya no.

**Acceptance Scenarios**:

1. **Given** un curso publicado con alumnos, videos y subtítulos, **When** la Dirección lo transfiere a otro docente,
   **Then** el catálogo, la página del curso, la clase y el asistente muestran el nombre del nuevo docente, y los alumnos
   conservan su acceso, progreso y certificados sin hacer nada.
2. **Given** un curso transferido, **When** el nuevo docente abre su panel, **Then** ve el curso con sus clases, videos,
   subtítulos, inscritos y ventas, y puede editarlo como cualquier curso suyo.
3. **Given** un curso transferido, **When** el docente anterior intenta verlo o editarlo, **Then** ya no aparece en su
   panel y la plataforma le niega el acceso.
4. **Given** un curso en revisión o en borrador, **When** se transfiere, **Then** conserva su estado y su historial de
   revisión.
5. **Given** un destino que no tiene rol Docente, **When** la Dirección intenta transferir, **Then** la transferencia se
   rechaza con un mensaje claro.
6. **Given** un curso con una subida de video o una generación de subtítulos en curso, **When** se transfiere, **Then**
   el proceso termina normalmente y el resultado queda en el curso del nuevo docente.

---

### User Story 4 - Auditoría de la incorporación (Priority: P2)

Cada acción de este flujo queda registrada con quién la hizo, a quién afectó, cuándo y el detalle relevante: envío,
aprobación y rechazo (con motivo) de solicitudes; creación, reenvío, revocación, aceptación y vencimiento de invitaciones;
asignación y retiro del rol Docente; transferencias de cursos (curso, docente anterior y nuevo). La Dirección consulta
este historial desde su panel, filtrando por persona, curso o tipo de acción.

**Why this priority**: la Dirección debe poder responder «quién dio este rol» o «quién movió este curso» y es un requisito
explícito, pero no bloquea a los demás flujos.

**Independent Test**: tras aprobar una solicitud, aceptar una invitación y transferir un curso, el historial de la
Dirección muestra las tres acciones con su autor, afectado, fecha y detalle.

**Acceptance Scenarios**:

1. **Given** cualquiera de las acciones listadas, **When** se completa, **Then** aparece en el historial con autor,
   afectado, fecha y detalle, y no puede editarse ni borrarse desde la plataforma.
2. **Given** el historial, **When** la Dirección filtra por una persona o un curso, **Then** ve solo las acciones que la
   involucran, de la más reciente a la más antigua.
3. **Given** una cuenta que no es de la Dirección, **When** intenta ver el historial, **Then** la plataforma se lo impide.

---

### User Story 5 - Cursos «Próximamente» (Priority: P3)

La Dirección puede aprobar un curso como «Próximamente» en vez de publicarlo, o pasar a «Próximamente» un curso
publicado. Ningún docente puede hacerlo por su cuenta (US7). El catálogo lo muestra con esa etiqueta, su
docente y su descripción, pero no se puede comprar ni inscribirse, y no muestra clases reproducibles. Cuando el curso
pasa a publicado, la etiqueta desaparece y se puede comprar. Hoy ningún curso la usa.

**Why this priority**: se pide mantenerla en el sistema para el futuro, pero no tiene uso inmediato.

**Independent Test**: se marca un curso como «Próximamente»; aparece en el catálogo con la etiqueta y sin botón de
compra; un intento de compra o inscripción directa se rechaza; al publicarlo vuelve a poder comprarse.

**Acceptance Scenarios**:

1. **Given** un curso «Próximamente», **When** un visitante lo ve en el catálogo o en su página, **Then** ve la etiqueta
   «Próximamente» y no ve botón de compra ni inscripción.
2. **Given** un curso «Próximamente», **When** alguien intenta comprarlo o inscribirse por cualquier vía, **Then** se
   rechaza con «Este curso aún no está disponible».
3. **Given** un curso «Próximamente», **When** pasa a publicado, **Then** la etiqueta desaparece y se puede comprar.

---

### User Story 6 - Datos demo locales con los docentes reales del piloto (Priority: P2)

En el entorno local (fase A) existen tres docentes demo varones, creados por invitación de la Dirección, y se les
transfieren los cursos: «Bases de datos relacionales con SQL» al docente 1, «Redes de computadoras: TCP/IP en la
práctica» al docente 2 y «Fundamentos de programación con Python» al docente 3. Mg. Rosa Tineo Cisneros ya no participa:
sus otros cuatro cursos («Estructuras de datos con Java», «Ingeniería de requisitos y
modelado con UML», «Introducción al aprendizaje automático» y «Seguridad informática para desarrolladores») pasan a
borrador y su nombre no aparece en ninguna parte pública. El catálogo público muestra solo
los tres cursos con sus tres docentes.

**Why this priority**: es lo que la demostración del proyecto necesita ver, y valida de punta a punta las historias 2 y 3
con datos reales.

**Independent Test**: tras ejecutar la preparación local, el catálogo muestra exactamente 3 cursos con los 3 nombres
nuevos, y una búsqueda del nombre «Rosa Tineo» en todas las páginas públicas no encuentra nada.

**Acceptance Scenarios**:

1. **Given** la preparación local ejecutada, **When** un visitante abre el catálogo, **Then** ve solo los cursos de SQL,
   Redes y Python, cada uno con su nuevo docente.
2. **Given** la preparación local ejecutada, **When** se revisan el catálogo, las páginas de curso, las clases, las
   respuestas del asistente y la verificación pública de certificados, **Then** el nombre «Rosa Tineo Cisneros» no
   aparece en ninguna.
3. **Given** los cuatro cursos restantes, **When** alguien intenta abrirlos o comprarlos desde fuera, **Then** no son
   visibles ni comprables; los alumnos que ya los tenían conservan su acceso.
4. **Given** la preparación local, **When** se ejecuta otra vez, **Then** el resultado es el mismo (no duplica docentes,
   invitaciones ni transferencias).
5. **Given** el entorno de AWS (fase B), **When** se despliega, **Then** parte de una base limpia y nada de esta
   preparación se copia allá.

---

### User Story 7 - Ningún cambio se publica sin la Dirección (Priority: P1)

Un docente nunca publica solo. Un curso nuevo ya pasa por la revisión de la Dirección; ahora también cualquier cambio a un
curso publicado: título, descripción, categoría, temario (secciones y clases), videos y subtítulos de las clases, precio,
modalidad, ventana de acceso y porcentaje para certificar. El docente prepara sus cambios en una versión en borrador del
curso y la envía a revisión; mientras tanto, alumnos y visitantes siguen viendo la versión publicada sin cambios. La
Dirección ve qué cambió respecto de la versión publicada (incluidos los videos nuevos, que puede reproducir) y la aprueba
o la rechaza con motivo. Al aprobarla, la nueva versión reemplaza a la publicada; al rechazarla, la publicada sigue igual
y el docente ve el motivo.

**Why this priority**: es la garantía de calidad de la Escuela: con docentes nuevos incorporados por postulación o
invitación, ningún contenido debe llegar a los alumnos sin que la Dirección lo vea. Hoy las ediciones de texto y temario
y los videos de un curso publicado salen al instante (spec 002 FR-013 y spec 015), y esta historia cierra ese hueco.

**Independent Test**: un docente cambia la descripción, agrega una clase y reemplaza el video de otra en un curso
publicado; un alumno inscrito y un visitante siguen viendo el contenido anterior; la Dirección ve los tres cambios,
reproduce el video nuevo y aprueba; entonces el alumno ve el nuevo contenido. Otro cambio rechazado no altera lo
publicado.

**Acceptance Scenarios**:

1. **Given** un curso publicado, **When** su docente edita cualquier dato, el temario o un video, **Then** el cambio
   queda en una versión en borrador del curso y lo publicado no cambia.
2. **Given** una versión en borrador con cambios, **When** el docente la envía a revisión, **Then** queda «Cambios en
   revisión», el docente ya no puede modificarla y puede retirarla para seguir editando.
3. **Given** cambios en revisión, **When** la Dirección abre la revisión, **Then** ve cada cambio frente al valor
   publicado (textos, clases agregadas, quitadas o movidas, videos nuevos o reemplazados) y puede reproducir los videos
   nuevos con sus subtítulos.
4. **Given** cambios en revisión, **When** la Dirección los aprueba, **Then** la nueva versión se ve en catálogo, página
   del curso y clases en pocos minutos; los alumnos inscritos conservan su progreso en las clases que siguen existiendo.
5. **Given** cambios en revisión, **When** la Dirección los rechaza con motivo, **Then** lo publicado sigue igual, la
   versión vuelve a borrador con el motivo visible para el docente y nada de lo rechazado llega a los alumnos.
6. **Given** un curso nuevo (nunca publicado), **When** el docente lo crea y lo edita, **Then** solo se publica cuando
   la Dirección aprueba su primera revisión (sin cambios respecto de hoy).
7. **Given** un docente, **When** intenta publicar, aprobar o hacer visible por su cuenta un curso o un cambio por
   cualquier vía, **Then** la plataforma lo impide: solo la Dirección decide.

---

### Edge Cases

- Una persona con una solicitud pendiente recibe una invitación directa y la acepta: la solicitud se cierra como
  «Aprobada por invitación» y no queda pendiente.
- La Dirección aprueba una solicitud de una cuenta que entretanto se volvió Docente por invitación: la aprobación no
  cambia nada y se registra como ya resuelta.
- Dos personas de la Dirección resuelven la misma solicitud a la vez: solo la primera decisión cuenta; la segunda ve que
  ya fue resuelta.
- El enlace de invitación se abre con otra cuenta iniciada: se pide cerrar sesión o ingresar con la cuenta del correo
  invitado; el rol nunca se asigna a una cuenta con otro correo.
- El correo no se puede enviar (proveedor caído): la acción (aprobación, invitación) queda hecha, el envío se reintenta y
  la Dirección ve que el correo está pendiente y puede reenviar la invitación.
- Se transfiere un curso al mismo docente que ya lo tiene: se rechaza sin cambios.
- Se quita el rol a un Docente mientras tiene la sesión abierta: pierde el acceso al panel docente a más tardar al
  renovar su sesión (en minutos) y cualquier acción docente desde ese momento se rechaza.
- La Dirección intenta quitarse el rol o cambiar el de otra persona de la Dirección desde estas pantallas: no está
  permitido; estas pantallas solo manejan el rol Docente.
- El enlace en la solicitud (CV o LinkedIn) no es una dirección web válida o usa un esquema peligroso: se rechaza al
  enviar.
- Los alumnos de un curso que pasa a borrador ya lo habían comprado: conservan el acceso a lo que compraron.
- Un video nuevo de una versión en revisión se genera y subtitula antes de la aprobación, pero solo se entrega a la
  Dirección y al docente; los alumnos siguen recibiendo el video publicado hasta que se apruebe.
- Un cambio aprobado quita una clase que un alumno ya completó: su avance y certificados se conservan; la clase deja de
  verse en el temario.
- Se transfiere un curso con cambios en borrador o en revisión: los cambios pasan con el curso al nuevo docente.
- Se quita el rol a un docente con cambios en borrador de un curso publicado: se pide transferir el curso antes (como en
  FR-015).

## Requirements *(mandatory)*

### Functional Requirements

**Postulación**

- **FR-001**: La plataforma MUST mostrar «Enseña en EIS-UNSCH» a todas las personas, con la explicación del programa, y
  MUST permitir postular solo a personas con sesión iniciada que no sean Docente ni Dirección.
- **FR-002**: Una solicitud MUST incluir especialidad (3–120 caracteres), presentación (50–2 000), un enlace web a CV o
  LinkedIn (solo `https`, máx. 300) y el curso que propone (título de 5–120 y resumen de 20–1 000).
- **FR-003**: Una persona MUST tener como máximo una solicitud pendiente, y tras un rechazo MUST esperar 30 días para
  volver a postular.
- **FR-004**: La persona MUST poder ver el estado de su solicitud y, si fue rechazada, el motivo.
- **FR-005**: La Dirección MUST ver las solicitudes pendientes de la más antigua a la más reciente, con su contenido, y
  MUST poder aprobarlas o rechazarlas; el motivo de rechazo MUST tener 10–500 caracteres.
- **FR-006**: Aprobar una solicitud MUST asignar el rol Docente a la cuenta y enviarle un correo de aprobación; rechazar
  MUST enviarle un correo con el motivo.
- **FR-007**: Una solicitud ya resuelta MUST NOT poder resolverse otra vez.

**Invitación directa**

- **FR-008**: La Dirección MUST poder invitar a una persona con nombre y correo; la plataforma MUST enviar un correo con
  un enlace personal de un solo uso que vence a los 7 días.
- **FR-009**: Al aceptar una invitación de un correo sin cuenta, la persona MUST crear una contraseña que cumpla la
  política vigente y MUST quedar con cuenta Docente y correo verificado; si el correo ya tiene cuenta, MUST ingresar con
  ella y esa cuenta MUST pasar a Docente.
- **FR-010**: Un enlace de invitación MUST dejar de servir al usarse, al vencer, al revocarse o al reenviarse; la
  plataforma MUST guardar solo una huella del enlace, nunca el enlace en claro.
- **FR-011**: La Dirección MUST ver las invitaciones con su estado (pendiente, aceptada, vencida, revocada), y MUST poder
  reenviar una pendiente o vencida y revocar una pendiente.
- **FR-012**: La plataforma MUST NOT crear una invitación para un correo que ya es Docente o Dirección, o que ya tiene
  una invitación pendiente.
- **FR-013**: Abrir enlaces de invitación MUST tener un límite de intentos por origen para impedir que se adivinen.

**Rol Docente**

- **FR-014**: La Dirección MUST poder quitar el rol Docente a una cuenta; la cuenta MUST pasar a Alumno.
- **FR-015**: Quitar el rol MUST rechazarse si la cuenta tiene cursos publicados, en revisión o «Próximamente», indicando
  cuáles; sus borradores MUST conservarse ocultos.
- **FR-015a**: Quitar el rol Docente MUST NOT borrar ningún curso, clase, video ni subtítulo, ni ninguna compra,
  inscripción, progreso o certificado de los alumnos.
- **FR-016**: Un cambio de rol MUST aplicarse en todos los servicios a más tardar al renovar la sesión, y las acciones
  docentes MUST rechazarse desde ese momento.

**Transferencia**

- **FR-017**: La Dirección MUST poder transferir un curso, en cualquier estado, a otra cuenta con rol Docente.
- **FR-018**: Una transferencia MUST conservar clases, videos, subtítulos, material del asistente, inscripciones, progreso,
  certificados, reseñas, ventas, cupones e historial de revisión del curso.
- **FR-019**: Tras una transferencia, el nombre mostrado del docente MUST ser el del nuevo en catálogo, página del curso,
  clase, asistente y paneles, en menos de 1 minuto.
- **FR-020**: Tras una transferencia, solo el nuevo docente (y la Dirección) MUST poder administrar el curso, incluidos
  videos y subtítulos; el anterior MUST perder el acceso.
- **FR-021**: Las ventas del curso MUST quedar asociadas al curso; el panel del nuevo docente MUST mostrar las del curso
  completo, y los registros de compra MUST conservar sus datos originales.
- **FR-022**: Transferir al mismo docente o a una cuenta sin rol Docente MUST rechazarse sin cambios.

**Auditoría**

- **FR-023**: Cada envío, aprobación y rechazo de solicitud; creación, reenvío, revocación, aceptación y vencimiento de
  invitación; asignación y retiro del rol Docente; y transferencia de curso MUST registrarse con autor, afectado, fecha,
  id de petición y detalle (motivo, curso, docente anterior y nuevo).
- **FR-024**: El registro de auditoría MUST ser de solo anexar: ninguna función de la plataforma MUST poder editarlo ni
  borrarlo.
- **FR-025**: La Dirección MUST poder consultar el historial de incorporación filtrando por persona, curso y tipo de
  acción, paginado de 20 en 20.

**«Próximamente»**

- **FR-026**: Solo la Dirección MUST poder marcar «Próximamente» un curso que aprueba o que ya está publicado; en ese estado MUST verse en el catálogo con la
  etiqueta, su docente y su descripción, y MUST NOT poder comprarse, inscribirse ni reproducirse.
- **FR-027**: Un curso «Próximamente» ya fue aprobado por la Dirección, por lo que MUST poder pasar a publicado sin una
  nueva revisión si su contenido no cambió; cualquier cambio de contenido sigue FR-034.

**Revisión de todo cambio (ningún docente publica solo)**

- **FR-034**: Todo cambio a un curso publicado o «Próximamente» —título, descripción, categoría, secciones,
  clases, orden, videos, subtítulos, precio, modalidad, ventana de acceso y porcentaje para certificar— MUST quedar en
  una versión en borrador del curso y MUST NOT verse en ninguna parte pública ni para los alumnos hasta que la Dirección
  la apruebe. Reemplaza la regla de spec 002 FR-013 que publicaba de inmediato las ediciones de texto y temario.
- **FR-035**: Un curso MUST tener como máximo una versión en borrador o en revisión a la vez; el docente MUST poder
  enviarla a revisión, retirarla mientras está en revisión y descartarla.
- **FR-036**: La revisión de la Dirección MUST mostrar cada cambio frente a lo publicado y MUST permitir reproducir los
  videos nuevos o reemplazados con sus subtítulos (mismo control de acceso de spec 015 FR-030).
- **FR-037**: Aprobar MUST reemplazar lo publicado por la nueva versión en un solo paso; rechazar MUST exigir un motivo
  de 10–500 caracteres y dejar lo publicado sin cambios.
- **FR-038**: Un video o subtítulo de una versión no aprobada MUST entregarse solo al docente dueño y a la Dirección;
  los alumnos MUST seguir recibiendo el video publicado.
- **FR-039**: Al aprobarse una versión, el progreso, los certificados y las reseñas de los alumnos MUST conservarse;
  las clases eliminadas dejan de mostrarse, pero el avance ya registrado en ellas no se pierde.
- **FR-040**: Ningún rol distinto de la Dirección MUST poder publicar un curso, aprobar una versión o cambiar el estado
  de un curso a publicado o «Próximamente», por ninguna vía.

**Retiro de cursos del catálogo**

- **FR-041**: La Dirección MUST poder retirar del catálogo un curso publicado, «Próximamente» o en revisión, que pasa a
  borrador con un motivo registrado; quienes ya lo compraron MUST conservar el acceso a su contenido, progreso y
  certificados, y el curso MUST dejar de verse y venderse.

**Correo**

- **FR-028**: Los correos de aprobación, rechazo e invitación MUST estar en español y MUST enviarse con el proveedor de
  correo del entorno (buzón local en desarrollo, proveedor real en AWS); un fallo de envío MUST reintentarse sin deshacer
  la acción.

**Datos demo locales (fase A)**

- **FR-029**: La preparación local MUST crear tres cuentas Docente demo de varones mediante invitación de la Dirección,
  con correos del dominio de demostración. Sus nombres los da la usuaria al llegar a esa tarea; no se inventan.
- **FR-030**: La preparación local MUST transferir «Bases de datos relacionales con SQL» al docente 1, «Redes de
  computadoras: TCP/IP en la práctica» al docente 2 y «Fundamentos de programación con Python» al docente 3, usando la
  misma función de transferencia de US3.
- **FR-031**: La preparación local MUST pasar a borrador (con la función de FR-041) los 4 cursos restantes de Mg. Rosa Tineo Cisneros
  («Estructuras de datos con Java», «Ingeniería de requisitos y modelado con UML», «Introducción al aprendizaje
  automático» y «Seguridad informática para desarrolladores»), conservando el acceso de quienes ya los compraron; ninguna
  página pública (catálogo, páginas de curso, clases, asistente, verificación de certificados, reseñas) MUST mostrar su
  nombre.
- **FR-032**: La preparación local MUST borrar los certificados de prueba ya emitidos con el nombre de Mg. Rosa Tineo
  Cisneros (en local hay 2: SQL y Python), con su documento descargable; dejan de verificarse públicamente. El progreso
  y la finalización de esos alumnos se conservan.
- **FR-033**: La preparación local MUST ser idempotente y MUST NOT ejecutarse en AWS; la fase B parte de una base limpia.

### Key Entities *(include if feature involves data)*

- **Solicitud para enseñar**: postulación de una cuenta; especialidad, presentación, enlace a CV o LinkedIn, curso
  propuesto (título y resumen), estado (en revisión, aprobada, rechazada), motivo de rechazo, quién y cuándo la resolvió.
- **Invitación de docente**: nombre y correo invitados, huella del enlace, vencimiento, estado (pendiente, aceptada,
  vencida, revocada), quién la creó, reenvíos y la cuenta que la aceptó.
- **Transferencia de curso**: curso, docente anterior, docente nuevo, quién la hizo y cuándo.
- **Evento de auditoría de incorporación**: tipo de acción, autor, afectado, curso (si aplica), fecha, id de petición y
  detalle.
- **Curso** (existente): gana el estado «Próximamente»; su docente responsable y nombre mostrado cambian con una
  transferencia.
- **Versión en borrador de un curso**: copia editable de los datos, el temario y los videos de un curso publicado;
  estado (borrador, en revisión, rechazada), motivo de rechazo, quién la envió y quién la resolvió. Al aprobarse pasa a
  ser lo publicado.
- **Cuenta** (existente): su rol pasa a Docente al aprobar o aceptar, y a Alumno al quitar el rol.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Una persona completa y envía su solicitud en menos de 5 minutos.
- **SC-002**: Una persona invitada pasa de abrir el correo a estar en su panel docente en menos de 2 minutos.
- **SC-003**: El correo de aprobación o de invitación llega al buzón en menos de 1 minuto en el 95 % de los casos.
- **SC-004**: Tras una transferencia, el 100 % de los alumnos inscritos conserva acceso, progreso y certificados, y el
  nuevo nombre del docente se ve en todas las páginas en menos de 1 minuto.
- **SC-005**: El 100 % de las acciones de incorporación aparece en el historial con autor, afectado y fecha.
- **SC-006**: Ningún enlace de invitación usado, vencido, revocado o reemplazado da acceso (0 aceptaciones indebidas en
  las pruebas).
- **SC-007**: Tras la preparación local, el catálogo público muestra exactamente 3 cursos con 3 docentes distintos y el
  nombre «Rosa Tineo» no aparece en ninguna página pública.
- **SC-008**: Todas las pantallas nuevas cumplen WCAG 2.1 AA en modo claro y oscuro.
- **SC-009**: En las pruebas, el 100 % de los cambios de un docente a un curso publicado (textos, temario, videos,
  precio) es invisible para alumnos y visitantes hasta que la Dirección los aprueba, y ninguna vía permite a un docente
  publicar por su cuenta.

## Assumptions

- Postular requiere tener cuenta (con correo verificado); quien no la tiene se registra primero con el flujo existente.
- La Dirección sigue siendo la única que asigna o quita el rol Docente; el cambio de rol existente se reutiliza y se
  amplía, y estas pantallas no tocan el rol Dirección.
- Las invitaciones vencen a los 7 días y el plazo para volver a postular tras un rechazo es de 30 días (valores
  habituales; ajustables por configuración).
- El curso propuesto en la solicitud es solo información para la Dirección: aprobar la solicitud no crea el curso; el
  docente lo crea después con el flujo existente y lo envía a revisión.
- Los videos, subtítulos y material del asistente de un curso no dependen del docente, por lo que una transferencia solo
  cambia el responsable y el nombre mostrado; no se copian ni mueven archivos.
- Las reseñas del curso se conservan y siguen mostrándose; no se reatribuyen al nuevo docente.
- No hay pagos a docentes en la plataforma, así que «ventas» se refiere a los registros de compra del curso, que no
  cambian con la transferencia.
- Mg. Rosa Tineo Cisneros conserva su cuenta y el rol Docente con sus cuatro borradores (ocultos); deja de tener los
  cursos de SQL, Redes y Python. Ya no es la cuenta para probar subidas de video en esos cursos: se usan las de los
  nuevos docentes.
- La función «Próximamente» se construye y se prueba, pero la preparación local no deja ningún curso en ese estado.
- Borrar esos certificados es aceptable porque son datos de prueba de la base local (decisión de la usuaria,
  2026-12-11); en producción un certificado emitido nunca se borra.
- Los nombres de los tres docentes demo los indica la usuaria cuando la implementación llegue a esa tarea.
- La revisión de todo cambio (US7) cambia el comportamiento de spec 002 FR-013 y de spec 015 (videos de cursos
  publicados): hoy esos cambios salen al instante. Los cambios ya publicados antes de esta spec no se revisan
  retroactivamente.
- En AWS (fase B) el correo se envía con el proveedor real del entorno, configurado en la spec de despliegue; esta spec
  solo exige el puerto de correo con su adaptador local y su adaptador falso para pruebas.
- Esta spec parte de la rama de la spec 015 (video propio con subtítulos), porque la demo local usa ese código; se
  fusiona después de 015, y la transferencia conserva los videos y subtítulos de ese modelo.

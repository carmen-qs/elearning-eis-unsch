# Feature Specification: Módulo de Catálogo de Cursos

**Feature Branch**: `002-catalogo-cursos`

**Created**: 2026-11-26

**Status**: Draft

**Input**: User description: "Módulo de Catálogo de cursos. Cualquier visitante, sin iniciar sesión, puede ver los cursos publicados con su categoría, docente, duración, precio, modalidad (de pago o gratuito por tiempo limitado) y valoración promedio; buscarlos por texto y filtrarlos por categoría, precio, modalidad y valoración; y ver el detalle de un curso con su temario (secciones y clases). Los docentes crean y editan sus cursos con secciones, clases, precio y modalidad; en los cursos gratuitos definen la ventana de acceso (fechas de inicio y fin) y el porcentaje mínimo de avance para certificar. Un curso nuevo queda en borrador, el docente lo envía a revisión y solo se publica cuando la Dirección de Escuela lo autoriza; la Dirección también puede rechazarlo con un motivo. Los estudiantes inscritos en un curso pueden dejar una reseña con valoración de 1 a 5 y comentario, una sola por curso, y editarla. El catálogo es la parte más consultada de la plataforma: miles de usuarios lo recorren a la vez, sobre todo al abrir la inscripción de un curso popular, y debe responder rápido sin sobrecargar la base de datos. Un curso publicado o editado debe verse actualizado en el catálogo en pocos minutos como máximo. Prioridades: P1 ver, buscar y filtrar el catálogo y el detalle; P2 gestión de cursos por el docente y autorización de la Dirección; P3 reseñas."

## Clarifications

### Session 2026-11-27

- Q: ¿Qué ediciones de un curso publicado requieren una nueva autorización de la Dirección antes de
  verse en el catálogo? → A: Solo los cambios de precio, modalidad, ventana de acceso y porcentaje
  mínimo para certificar; mientras se revisan, el curso sigue publicado con los valores anteriores.
  El resto de las ediciones se publica de inmediato.
- Q: ¿Se moderan las reseñas? → A: No hay moderación previa; la Dirección puede ocultar una reseña
  inapropiada indicando el motivo (P3).
- Q: ¿De dónde provienen la identidad y los roles? → A: Del módulo de autenticación, ya integrado en
  `main` (verificación de sesión, control de rol y claves públicas de firma).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Explorar, buscar y filtrar el catálogo y ver el detalle de un curso (Priority: P1) 🎯 MVP

Cualquier visitante, sin iniciar sesión, ve la lista de cursos publicados. Cada curso muestra su
categoría, docente, duración, precio, modalidad (de pago o gratuito por tiempo limitado) y
valoración promedio. Puede buscar por texto, filtrar por categoría, precio, modalidad y valoración,
y abrir el detalle de un curso con su temario: secciones y, dentro de ellas, clases.

**Why this priority**: es la puerta de entrada de la plataforma y la parte más consultada; sin ella
nadie puede descubrir ni comprar un curso. Por sí sola ya entrega valor (un catálogo público).

**Independent Test**: con cursos publicados de distintas categorías, precios y modalidades,
visitar el catálogo sin sesión, buscar una palabra, aplicar filtros combinados y abrir un curso:
la lista y el detalle muestran lo esperado y nunca aparece un curso que no esté publicado.

**Acceptance Scenarios**:

1. **Given** cursos publicados y otros en borrador, en revisión o rechazados, **When** un visitante
   sin sesión abre el catálogo, **Then** ve solo los publicados, cada uno con categoría, docente,
   duración, precio, modalidad y valoración promedio.
2. **Given** el catálogo con varios cursos, **When** el visitante escribe un texto en el buscador,
   **Then** ve los cursos cuyo título, descripción, categoría o docente coinciden, sin distinguir
   mayúsculas ni tildes ("programacion" encuentra "Programación").
3. **Given** el catálogo, **When** aplica filtros de categoría, rango de precio, modalidad y
   valoración mínima (por separado o combinados con la búsqueda), **Then** la lista contiene
   únicamente los cursos que cumplen todos los criterios, e indica cuántos son.
4. **Given** una combinación de búsqueda y filtros sin coincidencias, **When** el visitante la
   aplica, **Then** ve un mensaje claro de "sin resultados" con la opción de limpiar los filtros.
5. **Given** un curso publicado, **When** el visitante abre su detalle, **Then** ve la descripción,
   el docente, la categoría, la duración total, el precio y la modalidad, la valoración promedio
   con su número de reseñas, y el temario completo ordenado por secciones y clases (con la
   duración de cada clase).
6. **Given** un curso gratuito por tiempo limitado, **When** el visitante lo ve en la lista o en el
   detalle, **Then** se muestra su ventana de acceso (fecha de inicio y de fin) y el porcentaje
   mínimo de avance para certificar.
7. **Given** más cursos que los que caben en una página, **When** el visitante recorre la lista,
   **Then** puede avanzar por páginas manteniendo la búsqueda, los filtros y el orden elegidos.
8. **Given** el identificador de un curso que no existe o no está publicado, **When** un visitante
   intenta abrir su detalle, **Then** recibe un mensaje de "curso no encontrado", sin revelar si
   existe en otro estado.

---

### User Story 2 - El docente crea y edita sus cursos y los envía a revisión (Priority: P2)

El docente crea un curso con título, descripción, categoría, secciones y clases, y define su
precio y modalidad. Si el curso es gratuito, define además la ventana de acceso (fechas de inicio y
fin) y el porcentaje mínimo de avance para certificar. El curso nuevo queda en borrador; mientras
está en borrador el docente lo edita libremente y, cuando está listo, lo envía a revisión.

**Why this priority**: sin cursos no hay catálogo, pero requiere que el catálogo público (US1)
exista para tener sentido; es el segundo paso del flujo de negocio.

**Independent Test**: iniciar sesión como docente, crear un curso con dos secciones y tres clases,
editarlo, enviarlo a revisión y comprobar que no aparece en el catálogo público y que otro docente
no puede verlo ni modificarlo.

**Acceptance Scenarios**:

1. **Given** un docente con sesión iniciada, **When** crea un curso con sus datos básicos,
   **Then** el curso queda en estado "borrador", visible solo para ese docente y para la
   Dirección, y no aparece en el catálogo público.
2. **Given** un curso en borrador, **When** el docente agrega, edita, reordena o elimina secciones
   y clases, **Then** el temario refleja los cambios en el orden definido.
3. **Given** un curso en borrador, **When** el docente lo define como de pago, **Then** debe
   indicar un precio mayor que cero; **When** lo define como gratuito por tiempo limitado,
   **Then** debe indicar una ventana de acceso válida (inicio anterior al fin) y un porcentaje
   mínimo de avance para certificar entre 1 % y 100 %.
4. **Given** un borrador incompleto (sin descripción, categoría, ninguna sección con al menos una
   clase, o con precio o ventana inválidos), **When** el docente intenta enviarlo a revisión,
   **Then** el sistema lo impide y le indica en español exactamente qué falta.
5. **Given** un borrador completo, **When** el docente lo envía a revisión, **Then** el curso pasa
   a "en revisión", el docente ya no puede modificarlo mientras se revisa, y puede retirarlo de la
   revisión para volver a editarlo como borrador.
6. **Given** un curso rechazado, **When** el docente lo abre, **Then** ve el motivo del rechazo, lo
   corrige y puede volver a enviarlo a revisión.
7. **Given** un docente, **When** consulta "mis cursos", **Then** ve todos sus cursos con su estado
   (borrador, en revisión, publicado, rechazado) y nunca los de otros docentes.
8. **Given** una persona con rol de estudiante, o un docente que no es el autor del curso, **When**
   intenta crear, editar o enviar a revisión un curso ajeno, **Then** el sistema lo rechaza.

---

### User Story 3 - La Dirección autoriza o rechaza los cursos en revisión (Priority: P2)

La Dirección de Escuela ve la lista de cursos en revisión, examina cada uno (datos y temario) y
decide: autorizarlo, con lo que se publica en el catálogo, o rechazarlo indicando un motivo.

**Why this priority**: es la compuerta de calidad y lo que hace que un curso llegue al catálogo
público; sin ella ningún curso se publica.

**Independent Test**: con un curso en revisión, iniciar sesión como Dirección, autorizarlo y ver
que aparece en el catálogo público; con otro, rechazarlo con un motivo y ver que el docente lo
recibe con ese motivo y que el curso no aparece públicamente.

**Acceptance Scenarios**:

1. **Given** cursos en revisión, **When** la Dirección abre la bandeja de revisión, **Then** ve
   solo esos cursos, con los más antiguos primero, e identifica docente y fecha de envío.
2. **Given** un curso en revisión, **When** la Dirección lo autoriza, **Then** el curso pasa a
   "publicado", queda registrado quién lo autorizó y cuándo, y aparece en el catálogo público en
   pocos minutos.
3. **Given** un curso en revisión, **When** la Dirección lo rechaza sin indicar un motivo,
   **Then** el sistema lo impide; **When** lo rechaza con un motivo, **Then** el curso pasa a
   "rechazado" y el docente puede ver el motivo.
4. **Given** una persona con rol de docente o estudiante, **When** intenta autorizar o rechazar un
   curso (incluido uno propio), **Then** el sistema lo rechaza: solo la Dirección decide.
5. **Given** un curso que no está en revisión (borrador, publicado o rechazado), **When** la
   Dirección intenta autorizarlo o rechazarlo, **Then** el sistema lo impide con un mensaje claro.
6. **Given** un curso publicado cuyo docente edita la descripción o el temario, **When** guarda,
   **Then** el catálogo público muestra el cambio en pocos minutos sin nueva autorización.
7. **Given** un curso publicado cuyo docente cambia el precio, la modalidad, la ventana de acceso o
   el porcentaje para certificar, **When** guarda, **Then** el cambio pasa a revisión de la
   Dirección y el catálogo sigue mostrando los valores anteriores; **When** la Dirección lo
   autoriza, **Then** los nuevos valores se ven en pocos minutos; **When** lo rechaza con un
   motivo, **Then** se conservan los valores anteriores y el docente ve el motivo.

---

### User Story 4 - Reseñas y valoración de los estudiantes inscritos (Priority: P3)

Un estudiante inscrito en un curso puede dejar una reseña con una valoración de 1 a 5 y un
comentario. Solo puede dejar una por curso y puede editarla después. La valoración promedio del
curso se actualiza y se muestra en el catálogo y en el detalle.

**Why this priority**: mejora la confianza y la decisión de compra, pero el catálogo y la gestión
de cursos funcionan sin reseñas.

**Independent Test**: con un estudiante inscrito y otro que no lo está, dejar una reseña con el
primero, editarla, intentar una segunda y comprobar que el segundo es rechazado y que el promedio
del curso refleja la valoración vigente.

**Acceptance Scenarios**:

1. **Given** un estudiante inscrito en un curso publicado, **When** envía una valoración de 1 a 5
   con un comentario, **Then** la reseña queda registrada con su nombre y fecha, y se muestra en
   el detalle del curso.
2. **Given** un estudiante que ya reseñó un curso, **When** intenta crear otra reseña del mismo
   curso, **Then** el sistema lo impide y le ofrece editar la existente.
3. **Given** una reseña propia, **When** el estudiante cambia la valoración o el comentario,
   **Then** la reseña se actualiza, indica que fue editada y el promedio del curso se recalcula
   sin contar la valoración anterior.
4. **Given** una persona sin sesión, o un estudiante no inscrito en el curso, **When** intenta
   dejar una reseña, **Then** el sistema lo rechaza indicando el motivo.
5. **Given** una valoración fuera de 1 a 5 (o no entera) o un comentario vacío o demasiado largo,
   **When** el estudiante intenta enviarla, **Then** el sistema la rechaza con un mensaje en
   español que explica el límite.
6. **Given** un estudiante, **When** intenta editar la reseña de otra persona, **Then** el sistema
   lo rechaza.
7. **Given** un curso con reseñas, **When** un visitante abre su detalle, **Then** ve la
   valoración promedio, el número de reseñas y la lista de reseñas, de la más reciente a la más
   antigua y paginada.
8. **Given** una reseña inapropiada, **When** la Dirección la oculta indicando un motivo, **Then**
   deja de mostrarse al público y de contar en el promedio, se conserva con su motivo, y la
   Dirección puede volver a mostrarla; **When** otro rol intenta ocultarla o no indica motivo,
   **Then** el sistema lo impide.

---

### Edge Cases

- **Curso sin reseñas**: se muestra "Sin valoraciones" y no un promedio de 0; no aparece al filtrar
  por valoración mínima.
- **Ventana de curso gratuito vencida o aún no iniciada**: el curso conserva su ficha y detalle,
  pero se muestra como "acceso finalizado" o "acceso desde <fecha>", y no se ofrece inscripción
  fuera de la ventana. Por defecto, los cursos con ventana vencida no aparecen en el listado
  principal, pero siguen accesibles por su enlace directo.
- **Cambio de modalidad o precio en un curso con inscritos**: no altera el acceso de quienes ya se
  inscribieron; solo rige para nuevas inscripciones.
- **Edición simultánea** del mismo curso por dos sesiones del docente: la segunda en guardar no
  sobrescribe en silencio los cambios de la primera; se le avisa del conflicto.
- **Dos cursos con el mismo título**: se permiten, diferenciados por docente y categoría.
- **Eliminar secciones o clases** de un curso con inscritos: no se permite en cursos publicados con
  inscritos si ello deja a una persona sin contenido ya cursado (se conserva el contenido).
- **Docente que deja de serlo o cuenta eliminada**: sus cursos publicados siguen visibles con el
  nombre del docente; no se pueden editar mientras el autor no conserve el rol de docente. La reasignación del curso a otro
  docente queda fuera de esta versión.
- **Búsqueda con caracteres especiales o muy larga**: se trata como texto, nunca como instrucción;
  se rechaza con un mensaje si supera el máximo permitido.
- **Parámetros de filtro inválidos** (precio mínimo mayor que el máximo, valoración fuera de rango,
  página inexistente): el sistema responde con un mensaje claro en español, sin romper la página.
- **Reseña en un curso que deja de publicarse**: se conserva, pero deja de mostrarse mientras el
  curso no esté publicado.
- **Pico de visitas** al abrir la inscripción de un curso popular: el catálogo y el detalle siguen
  respondiendo con rapidez para todos los visitantes.
- **Catálogo vacío** (aún no hay cursos publicados): se muestra un mensaje amable, no una página
  rota.

## Requirements _(mandatory)_

### Functional Requirements

**Consulta pública (US1)**

- **FR-001**: El sistema MUST permitir a cualquier visitante, sin iniciar sesión, consultar la
  lista de cursos publicados y el detalle de cada uno.
- **FR-002**: El sistema MUST mostrar solo cursos en estado "publicado" en las consultas públicas;
  los borradores, los cursos en revisión y los rechazados MUST NOT ser visibles ni accesibles
  públicamente, ni siquiera conociendo su identificador.
- **FR-003**: Cada curso en la lista MUST mostrar título, categoría, docente, duración total,
  precio, modalidad (de pago o gratuito por tiempo limitado) y valoración promedio con el número
  de reseñas.
- **FR-004**: El sistema MUST permitir buscar por texto en el título, la descripción, la categoría
  y el nombre del docente, sin distinguir mayúsculas ni tildes.
- **FR-005**: El sistema MUST permitir filtrar por categoría, rango de precio, modalidad y
  valoración mínima, y combinar los filtros entre sí y con la búsqueda; el resultado MUST cumplir
  todos los criterios aplicados.
- **FR-006**: El sistema MUST ofrecer orden por relevancia (cuando hay búsqueda), más reciente,
  mejor valorado y precio, y paginar los resultados informando el total de coincidencias.
- **FR-007**: El detalle de un curso MUST incluir la descripción, el docente, la categoría, la
  duración, el precio y la modalidad, la valoración promedio y las reseñas, y el temario ordenado
  por secciones y clases con la duración de cada clase.
- **FR-008**: Para un curso gratuito por tiempo limitado, el sistema MUST mostrar la ventana de
  acceso (inicio y fin) y el porcentaje mínimo de avance para certificar.
- **FR-009**: Las consultas públicas MUST validar sus parámetros (texto, filtros, orden, página y
  tamaño de página) y rechazar los inválidos con mensajes en español.

**Gestión por el docente (US2)**

- **FR-010**: El sistema MUST permitir a un docente crear cursos con título, descripción,
  categoría, secciones, clases (título, duración y orden), precio y modalidad; un curso nuevo MUST
  quedar en estado "borrador".
- **FR-011**: Un curso de pago MUST tener un precio mayor que cero. Un curso gratuito por tiempo
  limitado MUST tener una ventana de acceso con inicio anterior al fin y un porcentaje mínimo de
  avance para certificar entre 1 % y 100 %.
- **FR-012**: Solo el docente autor MUST poder ver y modificar un curso mientras esté en borrador,
  rechazado o publicado (este último según FR-013); ningún otro docente ni estudiante MUST poder
  hacerlo. La Dirección MUST poder
  consultar cualquier curso.
- **FR-013**: El docente autor MUST poder editar un curso publicado. Las ediciones de título,
  descripción, categoría y temario (secciones y clases) MUST publicarse de inmediato. Los cambios de
  precio, modalidad, ventana de acceso o porcentaje mínimo para certificar MUST requerir una nueva
  autorización de la Dirección: el cambio queda en revisión, el curso MUST seguir publicado con los
  valores anteriores hasta que la Dirección autorice (entonces rigen los nuevos) y, si la Dirección
  lo rechaza con un motivo, los valores anteriores se conservan y el docente ve el motivo. Mientras
  un cambio esté en revisión, el docente MUST poder retirarlo.
- **FR-014**: El sistema MUST validar que un curso esté completo antes de enviarlo a revisión
  (descripción, categoría, al menos una sección con al menos una clase, y precio o ventana
  válidos) e indicar en español qué falta.
- **FR-015**: Un curso en revisión MUST NOT poder modificarse; el docente MUST poder retirarlo de la
  revisión para volver a editarlo como borrador.
- **FR-016**: El docente MUST poder consultar sus cursos con su estado y, si fueron rechazados, el
  motivo del rechazo; MUST poder corregir un curso rechazado y volver a enviarlo.

**Autorización por la Dirección (US3)**

- **FR-017**: Solo la Dirección MUST poder autorizar o rechazar cursos; ningún otro rol, ni el
  propio autor, MUST poder hacerlo.
- **FR-018**: La Dirección MUST poder ver los cursos en revisión (los más antiguos primero) y
  examinar sus datos y temario completos.
- **FR-019**: Al autorizar un curso en revisión, el sistema MUST publicarlo y registrar quién lo
  autorizó y cuándo; al rechazarlo, MUST exigir un motivo no vacío, registrar quién y cuándo, y
  dejar el motivo visible para el docente.
- **FR-020**: El sistema MUST impedir autorizar o rechazar un curso que no esté en revisión.
- **FR-021**: El sistema MUST conservar el historial de decisiones de revisión de cada curso
  (envíos, autorizaciones y rechazos, con fecha, autor y motivo).

**Reseñas (US4)**

- **FR-022**: Solo un estudiante inscrito en un curso MUST poder dejar una reseña de ese curso, con
  una valoración entera de 1 a 5 y un comentario de texto.
- **FR-023**: El sistema MUST permitir una única reseña por estudiante y curso, y permitir al
  estudiante editar su propia reseña (valoración y comentario), indicando que fue editada.
- **FR-024**: La valoración promedio y el número de reseñas de un curso MUST reflejar siempre la
  valoración vigente de cada reseña (una edición reemplaza la anterior, nunca se suma).
- **FR-025**: El sistema MUST validar la valoración (1 a 5) y el comentario (no vacío y con un
  máximo de longitud) y rechazar lo inválido con mensajes en español.
- **FR-026**: El sistema MUST mostrar las reseñas de un curso publicado, de la más reciente a la
  más antigua y paginadas, con el nombre del autor y la fecha.
- **FR-032**: La Dirección MUST poder ocultar una reseña inapropiada indicando un motivo no vacío, y
  volver a mostrarla; una reseña oculta MUST NOT mostrarse al público ni contar en la valoración
  promedio, y MUST conservarse con quién la ocultó, cuándo y el motivo. Ningún otro rol MUST poder
  hacerlo.

**Rendimiento y frescura**

- **FR-027**: Las consultas públicas del catálogo y del detalle MUST responder rápido aun con miles
  de visitantes simultáneos, sin que la carga de lectura degrade el resto de la plataforma.
- **FR-028**: Un curso publicado, o una edición que deba verse según FR-013, MUST aparecer
  actualizado en el catálogo público en pocos minutos como máximo; la valoración promedio MUST
  actualizarse dentro del mismo plazo.

**Transversales**

- **FR-029**: Todos los textos y mensajes dirigidos al usuario MUST estar en español.
- **FR-030**: Los cambios sensibles (envío a revisión, autorización, rechazo, cambio de precio,
  modalidad o ventana en un curso publicado) MUST registrarse con quién, cuándo y el valor
  anterior y el nuevo, para auditoría.
- **FR-031**: Las operaciones de docente, Dirección y estudiante MUST exigir una sesión válida y
  verificar el rol y la propiedad del recurso en cada petición; la consulta pública no MUST exigir
  sesión.

### Key Entities _(include if feature involves data)_

- **Curso**: título, descripción, categoría, docente autor, precio, modalidad (de pago o gratuito
  por tiempo limitado), duración total (suma de sus clases), estado (borrador, en revisión,
  publicado, rechazado) y fechas de creación y publicación. Para cursos gratuitos: ventana de
  acceso (inicio y fin) y porcentaje mínimo de avance para certificar.
- **Categoría**: nombre y descripción corta; agrupa cursos y sirve de filtro.
- **Sección**: parte ordenada del temario de un curso, con título.
- **Clase**: parte ordenada de una sección, con título y duración. Este módulo describe el temario;
  el contenido de cada clase (video, material) pertenece a otro módulo.
- **Revisión**: registro de cada envío, autorización o rechazo de un curso, con quién, cuándo y el
  motivo (obligatorio en un rechazo).
- **Reseña**: valoración entera de 1 a 5 y comentario de un estudiante inscrito sobre un curso;
  única por estudiante y curso; con fechas de creación y de última edición; puede estar oculta por
  la Dirección (con motivo, autor y fecha).
- **Cambio pendiente de autorización**: nuevos valores de precio, modalidad, ventana de acceso o
  porcentaje para certificar de un curso publicado, en espera de la decisión de la Dirección; el
  curso conserva sus valores vigentes mientras tanto.
- **Valoración del curso**: promedio y número de reseñas vigentes de un curso, derivados de sus
  reseñas.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: El 95 % de las visitas al catálogo, a una búsqueda con filtros o al detalle de un
  curso se muestra en menos de 1 segundo en condiciones normales de carga.
- **SC-002**: Con 5 000 visitantes recorriendo el catálogo y los detalles a la vez, el 95 % obtiene
  respuesta en menos de 2 segundos y menos del 1 % recibe un error del sistema.
- **SC-003**: Durante un pico de visitas a un curso popular, la plataforma sigue permitiendo iniciar
  sesión, comprar y avanzar en los cursos con normalidad (la carga del catálogo no degrada otras
  funciones).
- **SC-004**: Un curso autorizado por la Dirección, o una edición que deba verse, aparece
  actualizado en el catálogo en menos de 5 minutos en el 100 % de los casos.
- **SC-005**: Ningún curso que no esté publicado es visible para un visitante: 0 filtraciones de
  borradores, cursos en revisión o rechazados en la lista, el detalle o la búsqueda.
- **SC-006**: El 100 % de los cursos publicados fue autorizado por la Dirección: ningún curso llega
  al catálogo sin una decisión registrada de la Dirección, y ningún docente puede publicar el suyo.
- **SC-007**: El 100 % de los resultados de una búsqueda con filtros cumple todos los criterios
  aplicados, y la valoración promedio mostrada coincide con la de las reseñas vigentes.
- **SC-008**: Un docente con su contenido preparado crea un curso con 3 secciones y 9 clases y lo
  envía a revisión en menos de 15 minutos (se mide con la interfaz web; el servicio lo permite con
  tres operaciones: crear, reemplazar el temario y enviar).
- **SC-009**: El 90 % de los visitantes que busca un curso por tema lo encuentra y abre su detalle
  en menos de 1 minuto (se mide con la interfaz web).
- **SC-010**: Un estudiante inscrito deja una reseña en menos de 1 minuto, y el 100 % de las
  reseñas respeta una por estudiante y curso.
- **SC-011**: El 100 % de los mensajes y textos que devuelve el servicio está en español, y las
  pantallas del catálogo (interfaz web) cumplen los criterios de accesibilidad y adaptación a móviles
  de la plataforma.

## Assumptions

- **Dependencias**: la identidad y los roles (visitante, estudiante, docente, Dirección de Escuela)
  provienen del módulo de autenticación (`001-modulo-autenticacion`). Saber si un estudiante está
  inscrito en un curso proviene del módulo de compras e inscripciones; este módulo solo lo consulta.
- **Alcance**: el módulo cubre catálogo, gestión del curso y su temario, revisión y reseñas. La
  compra, la inscripción, el progreso, el video y los certificados pertenecen a otros módulos; aquí
  solo se definen y muestran los datos que ellos necesitan (precio, modalidad, ventana de acceso y
  porcentaje mínimo para certificar de los cursos gratuitos).
- **Moneda**: el precio se expresa en soles peruanos (PEN), con dos decimales.
- **Modalidades**: únicamente "de pago" y "gratuito por tiempo limitado". Un curso gratuito sin
  límite de tiempo no existe en esta versión.
- **Un solo docente por curso**; no hay coautoría. Las categorías las administra la Dirección y se
  asume una lista inicial acordada por la Escuela (no hay creación libre por los docentes).
- **Duración**: la duración total de un curso es la suma de las duraciones de sus clases.
- **Reglas de certificación de cursos de pago**: se definen en el módulo de certificados; este
  módulo solo guarda el porcentaje mínimo de los cursos gratuitos.
- **Orden por defecto del catálogo**: más recientes primero; con búsqueda, por relevancia.
- **Reseñas**: no hay moderación previa; la Dirección puede ocultar a posteriori una reseña
  inapropiada indicando el motivo (FR-032). No hay respuestas del docente en esta versión; un
  comentario admite hasta 2 000 caracteres. La valoración promedio se muestra con un decimal y no
  cuenta las reseñas ocultas.
- **Alcance de la entrega**: esta especificación se entrega como el servicio `services/catalog` y su
  API. Las pantallas de `apps/web` (catálogo, detalle, gestión del docente, bandeja de la Dirección)
  son una entrega posterior; los criterios que dependen de ellas (SC-008, SC-009 y la parte visual
  de SC-011) se verifican entonces.
- **Autenticación disponible**: el módulo de autenticación ya está integrado en `main`; este módulo
  reutiliza su verificación de sesión, su control de rol y sus claves públicas de firma, sin
  duplicarlos.
- **Retirada de cursos publicados** (despublicar o archivar) queda fuera de esta versión.
- **Frescura**: "pocos minutos" se concreta en menos de 5 minutos entre el cambio y su visibilidad
  pública.
- **Tamaño de página** por defecto de 12 cursos, con un máximo de 50.

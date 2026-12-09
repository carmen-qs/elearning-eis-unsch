# Feature Specification: Rediseño de la interfaz web (moderno y vibrante, modo claro y oscuro)

**Feature Branch**: `014-rediseno-ui`

**Created**: 2026-12-09

**Status**: Approved (2026-12-09, con los 3 ajustes de contraste)

**Input**: User description: "Rediseño de la interfaz web (apps/web) con estilo «moderno y vibrante», modo claro y oscuro, aplicado a TODAS las rutas mediante un sistema de diseño compartido (tokens de color + componentes reutilizables), sin cambiar funcionalidad ni rutas. Paleta, tipografía y radios definidos por la estudiante; catálogo con hero, buscador grande, chips de categoría y tarjetas por color de categoría; clase con video a la izquierda y asistente a la derecha, citas como chip coral clicable y aviso ámbar cuando el tema no se trató; fondo animado sutil de puntos solo en el hero; modo oscuro con botón luna/sol, recordado y sin parpadeo; precios de demostración desde S/ 10 verificados con el checkout de Culqi en modo integración; contraste WCAG AA verificado automáticamente en ambos modos; suite e2e en verde; capturas antes/después."

Extiende las specs 008, 009 y 010 (web pública, del estudiante y del docente y la Dirección). Se hace **antes** del primer despliegue real de la spec 013 para no pagar AWS mientras tanto; no depende de ella ni la modifica.

## Decisiones autónomas

- **DA-001 Un solo sistema de diseño.** El estilo se define una vez (colores, tipografía, radios, sombras y espaciado como tokens con nombre, más un juego de componentes reutilizables: botón, enlace-botón, campo, selector, tarjeta, chip, aviso, insignia, barra de progreso, título de página, encabezado y pie). Las pantallas usan esos componentes y tokens; ninguna pantalla define colores propios. Así el modo oscuro cubre todas las rutas cambiando solo los valores de los tokens.
- **DA-002 Sin cambios de funcionalidad ni de rutas.** Ningún flujo, ruta, texto de negocio, validación ni llamada a la API cambia. Solo cambian presentación y disposición. Las únicas incorporaciones visibles son el botón de tema, los chips de categoría (atajo equivalente al filtro de categoría que ya existe) y el aviso ámbar del «no se trató» (mismo texto, otro estilo).
- **DA-003 Dónde va el hero.** La portada (`/`) es la vitrina del catálogo: encabezado, hero en color primario con círculos decorativos coral y ámbar, el fondo animado de puntos y un buscador grande que lleva a `/cursos?q=…`; debajo, los chips de categoría y las tarjetas de cursos recientes. `/cursos` conserva su formulario de filtros (funciona sin JavaScript) con el nuevo estilo, añade los chips de categoría sobre los resultados y una banda de título en primario **sin** animación. El fondo animado existe solo en el hero de la portada.
- **DA-004 Colores por categoría.** Programación usa coral, Bases de datos verde y las categorías de arquitectura o ingeniería de software ámbar, con los valores dados. Las demás categorías (redes, sistemas operativos, matemática, etc.) reciben de forma estable uno de esos tonos o un cuarto tono violeta derivado del primario, siempre el mismo para la misma categoría. Cada categoría muestra además un ícono decorativo; el nombre de la categoría siempre va en texto.
- **DA-005 Valores del modo oscuro no dados.** Para los colores de categoría, el acento coral y ámbar, el verde de éxito, los avisos de error, éxito e información y el foco, el modo oscuro usa tonos derivados de la misma familia (fondo oscuro de baja luminosidad con texto claro) que cumplen AA; se documentan en el plan y los verifica la prueba automática.
- **DA-006 Tema elegido por la persona.** Por defecto se sigue la preferencia del sistema operativo. El botón del encabezado alterna claro/oscuro y la elección se recuerda en ese navegador. La página se pinta desde el primer instante con el tema correcto (sin destello del tema contrario). Si el navegador no permite guardar, el tema funciona igual durante la visita.
- **DA-007 Clase: asistente a la derecha.** En escritorio la clase muestra el video a la izquierda y el panel del asistente a la derecha; el temario pasa debajo del video. En móvil el asistente sigue siendo la hoja inferior que se abre con un botón (comportamiento de la spec 009). El encabezado de la clase muestra una barra de progreso verde con el porcentaje del curso.
- **DA-008 Mensajes fijos del asistente.** La respuesta fija «Ese tema no se trató en esta clase…» se reconoce porque empieza con esa frase (el servicio emite la frase completa y el gateway simulado de la e2e su versión corta) y se muestra como aviso ámbar; el resto de respuestas se muestran como burbuja de superficie y las preguntas del estudiante como burbuja en color primario.
- **DA-009 Animación responsable.** El fondo de puntos es decorativo (oculto a lectores de pantalla), no se dibuja si la persona pidió reducir el movimiento (se muestra estático o no se muestra), se detiene cuando la pestaña no está visible o el hero sale de la pantalla, y su costo de procesador se mantiene bajo (meta ≈5 % de un núcleo en una laptop típica).
- **DA-010 Precios de demostración.** Los cursos de pago de la demostración pasan a S/ 10, 19, 29, 39 y 49; los gratuitos siguen gratuitos. Se cambian en el entorno local de demostración (semilla y base ya sembrada) mediante los mismos caminos que usa la aplicación (edición del docente y aprobación de la Dirección si el flujo la exige), y se verifica una compra real en el checkout de Culqi en modo integración con el monto más bajo. Los datos de prueba de la suite e2e no cambian.
- **DA-011 Capturas antes y después.** Las capturas «antes» se toman con la interfaz actual antes de cambiar cualquier archivo de la interfaz; las «después», al terminar. Cada pantalla se captura en claro y en oscuro (la interfaz actual no tiene modo oscuro: su «antes oscuro» es la misma interfaz con el sistema en oscuro). Se guardan en `.local-evidencias/ui/` (no se versionan).

## Enmienda 1 (2026-12-09): estilo «premium» dorado, marrón, negro y blanco

Tras ver el catálogo implementado (commit 890d87a), la estudiante pidió un estilo más oscuro y moderno,
porque el violeta/coral «parece infantil», con dos referencias: sitios oscuros con dorado y títulos serif.
Esta enmienda **reemplaza** los valores de paleta, tipografía, colores por categoría y hero de las
decisiones y requisitos anteriores. El sistema de diseño (DA-001), las rutas, la funcionalidad, la
accesibilidad AA en ambos modos y las pruebas no cambian.

- **E-001 Paleta.** Negro cálido, marfil/blanco, dorado y marrón. Oscuro: fondo #0B0A08, superficie
  #15120E, texto #F5EFE6, secundario #B9AD9A, dorado #D4A843 (texto sobre él #1A1207), enlaces #E3C275.
  Claro: fondo #FAF7F2, superficie #FFFFFF, texto #14110D, secundario #5C5246, botón dorado oscuro
  #8A6516 con texto blanco, enlaces #7A5512, marrón #6B4423. Contrastes ≥ 5,3:1 (verificados).
- **E-002 Modo oscuro por defecto.** La web abre en oscuro para todos (reemplaza «según el sistema» de
  DA-006 y FR-007); el botón sol ofrece el modo claro (blanco, marfil y dorado oscuro) y la elección se
  recuerda, sin parpadeo.
- **E-003 Tipografía.** Títulos con serifa elegante (Cormorant Garamond 600–700) y texto en Inter;
  etiquetas pequeñas en mayúsculas espaciadas y en dorado. Reemplaza Plus Jakarta Sans (FR-004).
- **E-004 Imágenes reales.** Las tarjetas y el detalle muestran una **foto real por categoría** (libre de
  derechos, Unsplash/Pexels, autoalojada y oscurecida para el texto) en lugar del bloque de color con
  ícono (reemplaza DA-004 y FR-010 en lo visual; el nombre de la categoría sigue en texto). Los colores
  por categoría pasan a tonos café, oro y grafito.
- **E-005 Hero de la portada.** Fondo con la foto del letrero «ING DE SISTEMAS» de la Escuela (parte
  superior del afiche del Día del Ingeniero de Sistemas publicado por la EPIS), oscurecida con degradado;
  título serif con una palabra destacada en dorado que **cambia** («SQL», «Python», «Redes»…), un
  **brillo dorado** que recorre el título y **partículas doradas** (el fondo de puntos, ahora dorado).
  Todo respeta movimiento reducido y se pausa fuera de pantalla o con la pestaña oculta (DA-009 sigue).
- **E-006 Clase.** Burbujas del alumno en dorado, respuestas en superficie, cita como chip «▶ mm:ss» en
  marrón/cobre, aviso «no se trató» en ámbar oscuro, barra de progreso dorada.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Sistema de diseño y modo claro/oscuro en todas las rutas (Priority: P1) 🎯 MVP

Cualquier visitante o usuario ve todas las pantallas (catálogo, curso, aprender, comprar, mis cursos, mis compras, mis certificados, docente, Dirección, ingreso, registro, recuperación y verificación) con el nuevo estilo: fondo lavanda claro, superficies blancas con esquinas grandes, títulos en Plus Jakarta Sans e Inter para el texto, botones en violeta de al menos 44 px de alto. Desde el encabezado cambia a modo oscuro con un botón luna/sol y la elección se mantiene al navegar y al volver otro día.

**Why this priority**: es la base de todo el rediseño; sin tokens y componentes compartidos el resto se haría pantalla por pantalla y el modo oscuro quedaría incompleto.

**Independent Test**: recorrer todas las rutas en claro y en oscuro y comprobar que usan la paleta, que no queda ninguna superficie blanca ni texto oscuro sobre fondo oscuro en modo oscuro, y que la prueba automática de accesibilidad no reporta violaciones de contraste en ningún modo.

**Acceptance Scenarios**:

1. **Given** un navegador con preferencia de sistema oscura y sin elección guardada, **When** abre cualquier ruta, **Then** la ve en modo oscuro desde el primer pintado.
2. **Given** el modo claro, **When** pulsa el botón luna del encabezado, **Then** toda la página pasa a modo oscuro, el botón muestra el sol y anuncia la acción para lectores de pantalla («Activar modo claro»).
3. **Given** una elección guardada (oscuro) con el sistema en claro, **When** recarga o abre otra ruta, **Then** sigue en oscuro y no hay destello del tema claro.
4. **Given** cualquier ruta en cualquiera de los dos modos, **When** se analiza con la prueba automática de accesibilidad (WCAG 2.1 A y AA), **Then** no hay violaciones, incluido el contraste de color.
5. **Given** cualquier botón principal, **When** se mide, **Then** tiene al menos 44 px de alto y el foco del teclado es visible en ambos modos.
6. **Given** las pruebas e2e existentes, **When** se ejecutan tras el rediseño, **Then** todas pasan (los flujos no cambiaron).

---

### User Story 2 - Catálogo vibrante (Priority: P2)

Un visitante llega a la portada y ve un hero violeta con círculos coral y ámbar y un fondo sutil de puntos en movimiento, un buscador grande, chips de categoría y tarjetas de cursos con un bloque superior del color de su categoría e ícono, el docente, la duración, la valoración, el precio y un botón para ver el curso. En `/cursos` filtra con el formulario de siempre o con los chips.

**Why this priority**: es la primera impresión de la plataforma y la pantalla más visitada.

**Independent Test**: abrir `/` y `/cursos`, buscar un término desde el hero, filtrar por un chip de categoría y comprobar los resultados y la presentación de cada tarjeta.

**Acceptance Scenarios**:

1. **Given** la portada, **When** escribe «SQL» en el buscador del hero y lo envía, **Then** llega a `/cursos?q=SQL` con los resultados filtrados (igual que hoy desde el formulario).
2. **Given** la portada o `/cursos`, **When** toca el chip «Bases de datos», **Then** ve solo los cursos de esa categoría y el chip aparece como seleccionado (también para lectores de pantalla).
3. **Given** una tarjeta de curso, **When** se muestra, **Then** tiene el bloque superior del color de su categoría con su ícono, el nombre de la categoría, el título, el docente, la duración, la valoración, el precio (o «Gratis…») y un botón «Ver curso» que lleva al detalle.
4. **Given** la preferencia de reducir movimiento, **When** abre la portada, **Then** el fondo de puntos no se anima.
5. **Given** la portada abierta, **When** la pestaña pasa a segundo plano, **Then** la animación se detiene y se reanuda al volver.
6. **Given** un ancho de 360 px, **When** abre la portada o `/cursos`, **Then** no hay desplazamiento horizontal y los chips se acomodan en varias líneas o se desplazan dentro de su fila.

---

### User Story 3 - Clase con asistente a la derecha (Priority: P2)

Un estudiante inscrito abre una clase: el encabezado muestra el título y una barra verde con su avance; el video ocupa la izquierda y el asistente la derecha. Sus preguntas aparecen como burbujas violeta y las respuestas como burbujas de superficie; cada cita del minuto es un chip coral «▶ 03:15» que al tocarlo mueve el video. Si el tema no se trató, la respuesta aparece como un aviso ámbar.

**Why this priority**: es la pantalla diferenciadora del producto (asistente por clase) y la que más tiempo usa el estudiante.

**Independent Test**: en una clase con asistente, preguntar algo tratado (ver burbuja y chip de cita y comprobar que mueve el video) y algo no tratado (ver aviso ámbar), en ambos modos y en escritorio y móvil.

**Acceptance Scenarios**:

1. **Given** una clase en escritorio, **When** se carga, **Then** el video está a la izquierda, el asistente a la derecha y el temario debajo del video.
2. **Given** un curso con 40 % de avance, **When** abre una clase, **Then** el encabezado muestra una barra de progreso verde al 40 % con su texto «40 % del curso completado» accesible.
3. **Given** una respuesta con la cita `[03:15]`, **When** se muestra, **Then** aparece el chip coral «▶ 03:15» con nombre accesible «Ir al minuto 03:15 del video» (el mismo de hoy) y al tocarlo el video salta a ese minuto.
4. **Given** una pregunta sobre un tema no tratado, **When** llega la respuesta fija, **Then** se muestra como aviso ámbar con el mismo texto.
5. **Given** un móvil de 360 px, **When** abre la clase, **Then** el asistente se abre como hoja inferior con el botón «Preguntar al asistente», como hoy.

---

### User Story 4 - Precios de demostración desde S/ 10 con Culqi (Priority: P3)

En el entorno de demostración, los cursos de pago cuestan S/ 10, 19, 29, 39 y 49 (los gratuitos siguen gratis) y un estudiante puede comprar el de S/ 10 con una tarjeta de prueba en el checkout de Culqi en modo integración.

**Why this priority**: hace la demo más creíble y barata de mostrar, pero no afecta a la interfaz.

**Independent Test**: ver los precios en el catálogo local y completar una compra del curso de S/ 10 con tarjeta de prueba de Culqi hasta ver la matrícula y el historial de compras.

**Acceptance Scenarios**:

1. **Given** el entorno local sembrado, **When** abre el catálogo, **Then** los cursos de pago muestran S/ 10,00, 19,00, 29,00, 39,00 y 49,00 y los gratuitos «Gratis…».
2. **Given** el curso de S/ 10, **When** paga con una tarjeta de prueba aprobada de Culqi en modo integración, **Then** la compra se confirma, aparece en «Mis compras» por S/ 10,00 y el curso en «Mis cursos».

---

### User Story 5 - Evidencias antes y después (Priority: P3)

La estudiante cuenta con capturas de cada pantalla en claro y en oscuro, antes y después del rediseño, para su informe.

**Why this priority**: es evidencia académica; no cambia el producto.

**Independent Test**: comprobar que `.local-evidencias/ui/antes/` y `.local-evidencias/ui/despues/` tienen una captura por pantalla y modo con el mismo nombre.

**Acceptance Scenarios**:

1. **Given** el inicio de la implementación, **When** aún no se ha tocado la interfaz, **Then** existen las capturas «antes» de todas las pantallas en claro y oscuro.
2. **Given** el rediseño terminado, **When** se ejecuta el mismo guion de capturas, **Then** existen las capturas «después» con los mismos nombres.

### Edge Cases

- **Sin JavaScript**: el tema sigue la preferencia del sistema; el buscador del hero y los chips funcionan como enlaces y formularios normales.
- **Almacenamiento bloqueado** (navegación privada estricta): el botón de tema funciona durante la visita sin errores; al recargar vuelve a la preferencia del sistema.
- **Categoría nueva** creada por la Dirección: recibe un color e ícono por defecto estables, con contraste AA.
- **Curso sin valoraciones o gratuito**: la tarjeta muestra «Sin valoraciones» y «Gratis…» sin huecos.
- **Pantalla de error, 404, carga (esqueletos) y vacío**: usan el mismo estilo y funcionan en ambos modos.
- **Contenido externo**: el checkout de Culqi (formulario del proveedor) y los PDF de certificados conservan su propio estilo; la página que los contiene usa el nuevo.
- **Respuesta del asistente con error o límite**: el aviso de error mantiene su texto y estilo de error (no ámbar).
- **Pestañas con el hero fuera de la vista** o en segundo plano: la animación no consume procesador.
- **Zoom al 200 % y 360 px**: sin desplazamiento horizontal ni texto cortado.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: La web MUST definir los colores, tipografías, radios, sombras y espaciados como tokens con nombre en un único lugar, con valores para modo claro y oscuro, usando exactamente los valores de la paleta dada para los tokens especificados, salvo tres ajustes de contraste aprobados por la estudiante el 2026-12-09: texto de Programación #B23414 (en vez de #C23A18), verde #0E8A62 solo como relleno con texto de éxito #0B7352, y borde de campos #8A84A8 (claro) / #7A7399 (oscuro).
- **FR-002**: Todas las rutas existentes MUST usar solo esos tokens y los componentes compartidos; no MUST quedar colores fijos en las pantallas (salvo el negro del reproductor de video).
- **FR-003**: La web MUST ofrecer componentes compartidos para: botón (principal, secundario, acento, fantasma), enlace con estilo de botón, campo de texto, selector, área de texto, tarjeta, chip (seleccionable), insignia, aviso (error, éxito, información, advertencia), barra de progreso, título de página, encabezado, pie y estados de carga, vacío y error.
- **FR-004**: Los títulos MUST usar Plus Jakarta Sans (peso 700–800) y el texto Inter, servidas por la propia aplicación (sin peticiones a terceros en tiempo de ejecución).
- **FR-005**: Las tarjetas MUST tener radio de 22 px y los botones 12 px; todo botón o control interactivo principal MUST medir al menos 44 px de alto.
- **FR-006**: El encabezado MUST mostrar el logo, la navegación existente (según rol) y un botón de tema con ícono luna/sol, nombre accesible que describe la acción y estado anunciado.
- **FR-007**: El tema inicial MUST seguir la preferencia del sistema; la elección manual MUST recordarse en el navegador y aplicarse antes del primer pintado, sin destello.
- **FR-008**: La portada MUST mostrar el hero en color primario con círculos decorativos coral y ámbar, el fondo animado de puntos y un buscador grande que envía a `/cursos?q=…`.
- **FR-009**: La portada y `/cursos` MUST mostrar chips de categoría que filtran por categoría (conservando la búsqueda vigente en `/cursos`) e indican el seleccionado con `aria-current` o equivalente.
- **FR-010**: La tarjeta de curso MUST mostrar bloque superior del color de su categoría con ícono decorativo, nombre de la categoría, título, docente, duración, valoración, precio y botón «Ver curso»; el destino MUST ser el detalle del curso, con un solo punto de parada de teclado por tarjeta.
- **FR-011**: El fondo animado MUST ser decorativo, respetar la preferencia de reducir movimiento, detenerse con la pestaña oculta o fuera de la vista y mantener un costo de procesador bajo (meta ≈5 % de un núcleo).
- **FR-012**: La pantalla de clase MUST mostrar en escritorio el video a la izquierda y el asistente a la derecha, el temario debajo del video y una barra de progreso verde del curso en el encabezado; en móvil MUST conservar la hoja inferior del asistente.
- **FR-013**: En el asistente, las preguntas MUST mostrarse como burbuja en color primario y las respuestas como burbuja de superficie; las citas MUST mostrarse como chip coral «▶ mm:ss» clicable que mueve el video; la respuesta fija de «no se trató» MUST mostrarse como aviso ámbar.
- **FR-014**: El contraste de texto y de componentes MUST cumplir WCAG 2.1 AA en ambos modos, verificado por una prueba automática que recorre las rutas principales en claro y oscuro.
- **FR-015**: La suite e2e existente MUST seguir pasando sin cambiar lo que verifica (solo se permite ajustar selectores puramente visuales si alguno dependiera de la presentación).
- **FR-016**: Los cursos de pago de la demostración local MUST costar S/ 10, 19, 29, 39 y 49 y los gratuitos seguir gratis; MUST verificarse una compra con el checkout de Culqi en modo integración.
- **FR-017**: MUST existir capturas antes y después de cada pantalla en claro y oscuro en `.local-evidencias/ui/`.
- **FR-018**: Todos los textos nuevos (botón de tema, «Ver curso», etiquetas accesibles) MUST estar en español.

### Key Entities

- **Token de diseño**: nombre semántico (fondo, superficie, borde, texto, texto secundario, primario, texto sobre primario, enlace, coral, ámbar, verde, colores de categoría, avisos) con un valor por modo.
- **Tema**: claro u oscuro; origen (sistema o elección guardada).
- **Estilo de categoría**: color de fondo, color de texto e ícono asociados de forma estable a una categoría.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: El 100 % de las rutas de la aplicación se ven con el nuevo estilo en ambos modos (verificado con las capturas «después»).
- **SC-002**: 0 violaciones WCAG 2.1 A/AA (incluido contraste) en las rutas principales, en claro y en oscuro, según la prueba automática.
- **SC-003**: 100 % de las pruebas e2e y unitarias existentes pasan tras el rediseño.
- **SC-004**: 0 destellos del tema contrario al cargar con una elección guardada (comprobado por prueba automática del primer pintado).
- **SC-005**: El fondo animado usa como máximo ≈5 % de un núcleo de procesador en la medición local y 0 % con la pestaña oculta o con movimiento reducido.
- **SC-006**: Una compra de S/ 10 con tarjeta de prueba se completa en el checkout de Culqi en modo integración y queda en el historial.
- **SC-007**: Ninguna pantalla presenta desplazamiento horizontal a 360 px de ancho.

## Assumptions

- Las fuentes se incluyen en la aplicación al compilar (sin depender de servicios de terceros al navegar).
- «Arquitectura» corresponde a las categorías de arquitectura o ingeniería de software del catálogo; hoy la semilla tiene «Ingeniería de software» y no «Arquitectura».
- Las rutas `/verificar`, `/verificar-correo` y `/restablecer` también se rediseñan aunque no se nombraron (son parte de «todas las rutas»).
- El navegador por defecto de las pruebas es Chromium (escritorio y 360 px), como en la suite actual.
- La verificación con Culqi usa las llaves de integración que ya están en `.env` local; no se ejecuta nada en AWS.
- Las capturas y datos de demostración quedan en `.local-evidencias/`, que no se versiona.

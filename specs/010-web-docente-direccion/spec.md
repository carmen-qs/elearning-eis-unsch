# Feature Specification: Web del docente y de la Dirección

**Feature Branch**: `010-web-docente-direccion`

**Created**: 2026-11-29

**Status**: Draft

**Input**: User description: "Web del docente y de la Dirección (apps/web), RF-21 a RF-23: el docente gestiona sus cursos y ve el avance de sus estudiantes; la Dirección autoriza cursos y cambios, gestiona categorías y cupones, oculta reseñas, ve métricas (usuarios activos, inscripciones, cursos más vistos, preguntas frecuentes al asistente) y consulta eventos de seguridad y sesiones."

## Decisiones autónomas

- **DA-001 Rutas protegidas por rol** (`/docente/**` para docentes y Dirección; `/direccion/**` solo Dirección) con un `RequireRole` de cliente. Es solo comodidad de interfaz: la autorización real la hace cada servicio (rol del JWT y propiedad del recurso).
- **DA-002 Backend mínimo nuevo para los datos que faltaban** (todo agregado y sin datos personales): `auth GET /admin/metrics` (usuarios por rol, activos en 24 h y 7 d, sesiones abiertas), `purchase GET /admin/metrics` (inscripciones, pagos, ingresos, cupones activos), `progress GET /teacher/courses/{id}/stats` (avance agregado del curso) y `GET /admin/top-courses` (cursos con más estudiantes activos en 30 días), `ai-assistant GET /teacher/courses/{id}/frequent-questions` y `GET /admin/frequent-questions` (preguntas hechas por ≥ 2 estudiantes, normalizadas, últimos 30 días). El temario interno del catálogo ahora incluye `teacherId` para que `progress` y `ai-assistant` comprueben que el curso es del docente.
- **DA-003 Privacidad de las estadísticas.** El docente ve cifras agregadas (inscritos, quienes empezaron, completaron, avance medio, avance por clase), nunca nombres de estudiantes; las preguntas frecuentes solo incluyen las hechas por 2 o más estudiantes distintos.
- **DA-004 Edición de cursos con control de versión.** Cada guardado envía la `version` leída; un `409 EDIT_CONFLICT` pide recargar sin perder lo escrito. Los cambios sensibles de un curso publicado quedan "pendientes de autorización" (ya lo hace el catálogo) y la interfaz lo explica.
- **DA-005 Temario editable por reemplazo** (secciones y clases con subir, bajar y quitar); la duración se escribe en minutos y se envía en segundos. Los videos de Cloudflare Stream se asignan por clase (UID) en un paso aparte.
- **DA-006 La Dirección decide con motivo.** Rechazar exige un motivo (mínimo 5 caracteres) que ve el docente; autorizar y rechazar piden confirmación explícita.
- **DA-007 Auditoría (RF-23) en servidor.** Las acciones administrativas ya quedan registradas por el catálogo (autorizaciones), compra (cupones) y autenticación (roles y eventos de seguridad); la interfaz muestra los eventos de seguridad y permite cambiar el rol, y no duplica registros en el cliente.
- **DA-008 E2E hermético** con el gateway simulado ampliado; la prueba con servicios reales sigue pendiente de infraestructura (spec 012).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - El docente crea y envía un curso a revisión (Priority: P1) 🎯 MVP

El docente crea un curso (borrador), edita sus datos, arma el temario, asigna los videos, ve el estado y lo envía a la Dirección; si lo rechazan, ve el motivo y puede corregir y reenviar.

**Acceptance Scenarios**:

1. **Given** un docente con sesión, **When** crea un curso con título y categoría, **Then** queda en borrador y entra al editor.
2. **Given** el editor, **When** agrega secciones y clases, las reordena y guarda, **Then** el temario se reemplaza y la duración total se recalcula.
3. **Given** un temario guardado, **When** asigna el UID de video de una clase, **Then** queda guardado y se puede quitar.
4. **Given** un borrador completo, **When** lo envía a revisión, **Then** pasa a "en revisión" y puede retirarlo; uno incompleto muestra qué falta.
5. **Given** otro usuario editó el curso, **When** guardo con una versión vieja, **Then** veo el conflicto y puedo recargar sin perder lo que escribí.
6. **Given** un estudiante, **When** abre `/docente`, **Then** ve que no tiene permiso.

### User Story 2 - El docente ve el avance de sus estudiantes y sus dudas (Priority: P2)

Para cada curso publicado, el docente ve inscritos, quiénes empezaron y terminaron, el avance medio y por clase, y las preguntas frecuentes al asistente.

**Acceptance Scenarios**:

1. **Given** un curso con actividad, **When** abro sus estadísticas, **Then** veo cifras agregadas y el avance por clase, sin nombres.
2. **Given** preguntas repetidas por varios estudiantes, **When** consulto, **Then** veo las más frecuentes con cuántos estudiantes las hicieron.
3. **Given** un curso sin actividad, **When** consulto, **Then** veo un estado vacío claro.

### User Story 3 - La Dirección autoriza o rechaza cursos y cambios (Priority: P1)

La Dirección ve la bandeja de revisión (los más antiguos primero), examina el curso (datos, temario, cambio pendiente e historial) y autoriza o rechaza con motivo.

**Acceptance Scenarios**:

1. **Given** envíos pendientes, **When** abro la bandeja, **Then** los veo del más antiguo al más reciente con el docente y el tipo (publicación o cambio).
2. **Given** un envío, **When** lo autorizo (con confirmación), **Then** desaparece de la bandeja y el curso se publica o el cambio rige.
3. **Given** un envío, **When** lo rechazo sin motivo, **Then** la interfaz exige el motivo; con motivo, lo rechaza.
4. **Given** una reseña inapropiada, **When** la oculto indicando el motivo, **Then** deja de mostrarse al público y puedo volver a mostrarla.

### User Story 4 - Categorías y cupones (Priority: P2)

La Dirección crea y renombra categorías, y crea, lista y desactiva cupones de descuento.

**Acceptance Scenarios**:

1. **Given** el formulario de categorías, **When** creo una con nombre repetido, **Then** veo el motivo en español.
2. **Given** el formulario de cupones, **When** creo uno con porcentaje, vigencia y usos máximos, **Then** aparece en la lista con su estado y usos; puedo desactivarlo.

### User Story 5 - Métricas, seguridad y sesiones (Priority: P2)

La Dirección ve usuarios activos, inscripciones, ingresos, cursos más activos y preguntas frecuentes; consulta los eventos de seguridad con filtros, las sesiones de una cuenta y cambia roles.

**Acceptance Scenarios**:

1. **Given** actividad en la plataforma, **When** abro el panel, **Then** veo las métricas agregadas y los cursos con más estudiantes activos.
2. **Given** eventos de seguridad, **When** filtro por tipo o cuenta, **Then** veo solo los que coinciden, con paginación.
3. **Given** el identificador de una cuenta, **When** consulto sus sesiones, **Then** veo dispositivo, país, fechas y si fue sospechosa.
4. **Given** una cuenta, **When** le asigno el rol de docente, **Then** queda registrado y se confirma.

## Requirements _(mandatory)_

- **FR-001**: Las áreas `/docente` y `/direccion` MUST exigir sesión y el rol correspondiente en la interfaz, y cada acción MUST ser autorizada por el servicio (rol y propiedad).
- **FR-002**: El editor del docente MUST controlar la versión del curso y no perder lo escrito ante un conflicto.
- **FR-003**: La Dirección MUST confirmar autorizar y MUST indicar un motivo al rechazar u ocultar una reseña.
- **FR-004**: Las estadísticas MUST ser agregadas y anónimas (DA-003).
- **FR-005**: El panel MUST mostrar usuarios activos, inscripciones, cursos más activos y preguntas frecuentes (RF-21), y el docente el avance de sus estudiantes y las preguntas frecuentes de sus cursos (RF-22).
- **FR-006**: Categorías, cupones, roles, eventos de seguridad y sesiones MUST gestionarse desde la interfaz usando las API existentes (RF-23 se mantiene en el servidor).
- **FR-007**: Español, WCAG 2.1 AA (axe), 360 px sin desplazamiento horizontal y estados de carga, vacío y error.

## Success Criteria _(mandatory)_

- **SC-001**: Un docente completa crear → temario → video → enviar a revisión sin salir del editor.
- **SC-002**: Ningún dato personal de estudiantes aparece en las estadísticas del docente (verificado por pruebas).
- **SC-003**: Un docente nunca ve estadísticas ni preguntas de un curso ajeno (404).
- **SC-004**: Las páginas nuevas pasan axe (WCAG 2.1 A/AA) sin violaciones.

## Assumptions

- La Dirección identifica cuentas por su identificador (no hay buscador de usuarios en esta versión).
- Subir videos y materiales a Cloudflare Stream se hace en su consola; aquí solo se asigna el UID.

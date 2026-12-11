# Research: Incorporación de docentes (017)

Cada decisión indica qué se eligió, por qué y qué se descartó. Parte del código de la rama 015 (video propio).

## R-01 Dónde viven postulaciones, invitaciones y el rol

- **Decision**: en `auth`. Tablas nuevas `teacher_applications` y `teacher_invitations` en el esquema `auth`. El cambio
  de rol reutiliza `role_changes` y `changeRole`, ampliado con un origen (`application`, `invitation`, `manual`).
- **Rationale**: auth ya es dueño de cuentas, roles, contraseñas (argon2), tokens de un solo uso (`email_tokens`) y
  eventos de seguridad. Así la invitación crea la cuenta y asigna el rol en una sola transacción.
- **Alternatives**: un servicio nuevo `onboarding` (más despliegue y otra base, sin beneficio: principio X); el catálogo
  (no conoce cuentas ni contraseñas).

## R-02 Enlace de invitación de un solo uso

- **Decision**: 32 bytes aleatorios en base64url; en la base solo se guarda el SHA-256 (`token-hash.ts`, igual que
  `email_tokens`). Vence a los 7 días (`INVITATION_TTL_DAYS`, configurable). Para consumirlo se usa
  `UPDATE … SET accepted_at = now() WHERE id = $1 AND status = 'pending' AND expires_at > now()`, de modo que un segundo
  uso concurrente no afecta ninguna fila. Reenviar genera un token nuevo, reemplaza el hash y renueva el vencimiento, así
  el enlace anterior deja de servir.
- **Abrir el enlace**: `GET /auth/invitations/{token}` responde el estado y el correo enmascarado, con un límite de
  10 intentos por IP cada 15 minutos. Reutiliza el limitador de Redis de `login-throttle` (FR-013).
- **Vencimiento**: se calcula al leer: una invitación pendiente con `expires_at` vencido se muestra «vencida». Un
  trabajo diario marca `expired` y registra el evento de auditoría `teacher_invitation.expired`.
- **Alternatives**: JWT firmado sin estado (no se puede revocar ni reenviar sin una lista negra); reutilizar
  `email_tokens` (exige `user_id`, y el invitado puede no tener cuenta).

## R-03 Aceptar la invitación con o sin cuenta

- **Decision**:
  - **Sin cuenta**: `POST /auth/invitations/{token}/accept` con nombre y contraseña. En una sola transacción crea la
    cuenta (rol `teacher`, `email_verified_at = now()`), consume la invitación, cierra con `approved_by_invitation` la
    solicitud pendiente si la hubiera, registra el cambio de rol y la auditoría, y abre una sesión (mismas cookies que el
    login).
  - **Con cuenta**: el mismo endpoint exige sesión iniciada y que el correo normalizado de la sesión coincida con el
    invitado; si no coincide responde 409 `INVITATION_EMAIL_MISMATCH`. Cambia el rol y luego rota la sesión con
    `refresh`, para que el JWT nuevo ya lleve `teacher`.
- **Rationale**: el rol nunca se asigna a una cuenta con otro correo (caso borde de la spec).

## R-04 Propagación del cambio de rol (FR-016)

- **Decision**:
  - El JWT de acceso dura 15 min (`ACCESS_TTL_SECONDS`) y `refresh` relee el rol de la base. Al **quitar** el rol, auth
    además revoca las sesiones de esa cuenta (como al restablecer la contraseña), así que el próximo `refresh` exige un
    nuevo ingreso y el JWT viejo vence en ≤ 15 min.
  - El catálogo autoriza la edición por `teacher_id` (dato vivo), por lo que una transferencia surte efecto de inmediato.
  - Al **dar** el rol se rota la sesión de quien acepta; en una aprobación, el panel docente aparece en el siguiente
    `refresh` (≤ 15 min) o al volver a ingresar.
- **Alternatives**: un registro en Redis con la versión del rol de cada cuenta, consultado en cada petición. Agrega una
  consulta por petición en todos los servicios; se descarta porque quitar el rol exige que el docente no tenga cursos
  activos (FR-015), así que el riesgo en esa ventana es mínimo.

## R-05 Quitar el rol sin perder datos (FR-014, FR-015, FR-015a)

- **Decision**: auth consulta al catálogo `GET /internal/teachers/{id}/courses?status=published,in_review,coming_soon`
  (con `X-Internal-Token`). Si hay cursos, responde 409 `TEACHER_HAS_ACTIVE_COURSES` con la lista. No se borra ningún
  curso ni ninguna compra: el catálogo deja los borradores con su `teacher_id`, ocultos porque solo su dueño o la
  Dirección los ven.
- **Rationale**: un servicio habla con otro solo por su API (constitución). Si el catálogo no responde, auth rechaza con
  503 en vez de arriesgarse.

## R-06 Transferencia de curso (US3)

- **Decision**: `POST /catalog/director/courses/{id}/transfer {teacherId}`, solo para la Dirección. El catálogo pide a
  auth `GET /internal/users/{id}/profile`, ampliado con `role`, para validar que el destino sea docente y obtener su
  nombre. Luego, en una transacción:
  - cambia `teacher_id`, `teacher_name` y `version + 1`;
  - registra `audit_log` con la acción `course.transferred`, el `before` y el `after`;
  - escribe en el outbox `course.transferred` con `{courseId, fromTeacherId, toTeacherId, teacherName}`;
  - invalida la caché pública del curso y del listado.
- **Qué no se mueve**: videos, subtítulos, RAG, inscripciones, progreso, certificados y compras se identifican por
  `courseId`/`lessonId`, así que no se mueve ningún dato. Los cambios en borrador o en revisión pasan con el curso,
  porque la propiedad se verifica con el `teacher_id` vivo.
- **Efectos en otros servicios**:
  - **Búsqueda**: `search_vector` incluye el nombre del docente; el trigger existente (`UPDATE OF … teacher_name`) lo
    recalcula en la misma actualización, y se verifica con una prueba.
  - **progress**: en la rama docente de la reproducción usa el temario `fresh` (≤ 10 s, como en 015), así el docente
    anterior pierde la reproducción en segundos sin esperar la caché de 5 min. Los alumnos no cambian.
  - **ai-assistant**: `teacherOf` (dueño para administrar subtítulos) se pide al catálogo en cada operación
    administrativa, sin caché, así que no necesita cambios.
  - **notification-worker**: ignora `course.transferred` (la spec no pide aviso).
- **Alternatives**: copiar el curso a nombre del nuevo docente (rompe progreso, certificados y compras).

## R-07 Ningún cambio se publica sin la Dirección (US7)

- **Situación hoy**: `update-course` y `replace-syllabus` aplican al instante título, descripción, categoría y temario
  de un curso publicado; solo precio, modalidad, ventana y porcentaje generan una `Submission(kind=change)`. Con 015,
  subir o reemplazar el video de una clase publicada lo deja visible apenas queda `ready`.
- **Decision**: una **versión en borrador** por curso, en la tabla `course_drafts` (PK `course_id`):
  - Guarda un documento JSON completo con los datos, los términos y el temario con los videos de cada clase, más
    `base_version`.
  - Para un curso `published` o `coming_soon`:
    - `update-course` y `replace-syllabus` escriben en el borrador; si no existe, lo crean copiando lo publicado.
    - Enviar a revisión crea `Submission(kind=change, proposed = documento)` y bloquea el borrador.
    - Retirar devuelve el borrador a editable.
    - Aprobar aplica el documento a las tablas vivas en una transacción y borra el borrador.
    - Rechazar guarda el motivo y devuelve el borrador a editable.
  - El flujo actual de cambio de precio queda absorbido: ya no hay ediciones inmediatas.
  - Para cursos `draft` o `rejected` no cambia nada: se editan las tablas vivas.
- **Ids estables**: las clases nuevas del borrador reciben su UUID al crearse, así que al aprobar se insertan con ese
  id y el progreso siempre apunta a ids estables. Las clases quitadas se borran al aprobar; `lesson_progress` vive en
  progress, así que el avance registrado se conserva (FR-039).
- **Conflicto**: si `courses.version` cambió desde `base_version` (por ejemplo, una transferencia), al aprobar se
  vuelven a aplicar solo los campos de contenido. La transferencia no toca contenido, así que no hay conflicto real; se
  prueba.
- **Alternatives**:
  - Filas sombra en `sections` y `lessons` con un indicador `draft`: cada consulta pública necesitaría un filtro y el
    riesgo de filtrar mal es alto.
  - Versionar todas las tablas: demasiada complejidad (principio X).

## R-08 Videos de una versión en borrador (FR-038)

- **Decision**:
  - Se quita la FK `lesson_videos.lesson_id → lessons` y la validación pasa a la aplicación: la clase debe existir en lo
    vivo o en el borrador del curso. Así se puede subir video a una clase que todavía solo existe en el borrador.
  - Al quedar `ready` un video de un curso `published` o `coming_soon`, el trabajo de 015 no toca
    `lessons.stream_video_uid`: escribe el `videoId` en el borrador y emite `lesson.video.staged`.
  - ai-assistant, ante `staged`, transcribe y guarda el VTT (la Dirección los revisa con subtítulos), pero **no**
    ingiere el RAG, para que el asistente nunca responda con contenido sin aprobar.
  - Al aprobar, el catálogo emite `lesson.video.ready` para cada video nuevo y `lesson.video.removed` para cada
    reemplazado. ai-assistant reutiliza la transcripción existente e ingiere el RAG; el video viejo se borra con el
    trabajo de limpieza de 015.
  - Al rechazar o descartar, los videos del borrador quedan pendientes de limpieza a los 7 días, por si el docente los
    reutiliza en otro envío.
- **Reproducción**:
  - El temario interno del catálogo acepta `include=draft`, que devuelve el temario del borrador.
  - progress lo pide solo para la Dirección y para el docente dueño (rama `fresh`). Los alumnos siempre reciben lo vivo.

## R-09 «Próximamente» (US5) y retiro de cursos (FR-041)

- **Decision**:
  - Se agrega el valor `coming_soon` a `CourseStatus`. El listado y el detalle públicos muestran `published` y
    `coming_soon`, con `status` en el DTO. El temario público de un `coming_soon` lleva títulos sin video.
  - purchase y la inscripción gratuita exigen `status === 'published'`; si no, responden 409 `COURSE_NOT_AVAILABLE`
    «Este curso aún no está disponible».
  - Para la Dirección: `approve-submission` acepta `as: 'published' | 'coming_soon'`, y
    `POST /catalog/director/courses/{id}/status` admite `coming_soon → published`, `published → coming_soon` y `retire`.
  - Retirar (`→ draft`): retira cualquier `Submission` pendiente, registra un motivo y emite `course.retired`.
- **Acceso de compradores a cursos retirados**: progress, después de confirmar la inscripción, pide el temario con
  `include=unpublished` (servicio a servicio) y acepta cursos `draft` solo si el usuario está inscrito. Mis cursos y Mis
  certificados siguen mostrándolos.

## R-10 Auditoría (US4)

- **Decision**: cada servicio audita lo suyo y la Dirección lo ve en un panel con dos pestañas:
  - **Docentes**, desde auth: `security_events`, con nuevos `type` `teacher_application.submitted|approved|rejected`,
    `teacher_invitation.created|resent|revoked|accepted|expired` y `role_changed` (con `source`).
  - **Cursos**, desde catalog: `audit_log`, con `course.transferred`, `course.retired`, `course.status_changed` y
    `course.draft_submitted|approved|rejected`.
  - Las dos aceptan filtros (persona, curso, tipo) y paginación por cursor de 20.
  - Las dos tablas solo reciben inserciones: el usuario de la aplicación pierde `UPDATE` y `DELETE` sobre ellas con un
    `REVOKE` en la migración (FR-024). Se verifica con una prueba.
- **Alternatives**: un servicio de auditoría central (más infraestructura); fusionar las dos fuentes en el servidor
  (paginación cruzada compleja, sin valor para la Dirección).

## R-11 Correos (FR-028)

- **Decision**:
  - `EmailMessage.type` gana `teacher_invitation`, `teacher_application_approved` y `teacher_application_rejected`,
    con los campos opcionales `reason`, `inviterName` y `courseTitle`.
  - Las plantillas en español van en `notification-worker/src/domain/templates.ts`.
  - El envío sigue el camino actual: el stream `notifications:email` → notification-worker → Mailpit (local) o el
    adaptador SES ya existente (AWS, fase B). El stream ya reintenta, así la acción no se deshace si falla el correo.
  - En el panel, la invitación muestra «Correo enviado» o «Pendiente de envío» según el evento de entrega. Si la
    complejidad lo exige, se muestra solo la fecha del último envío, sin estado de entrega.

## R-12 Preparación local de la fase A (US6)

- **Decision**: script `scripts/demo/fase-a-docentes.mjs`, versionado y sin secretos. Usa solo la API pública:
  - ingresa como Dirección y crea las invitaciones;
  - lee los enlaces en Mailpit (`localhost:8025`) y acepta cada invitación con una contraseña de
    `DEMO_TEACHER_PASSWORD`;
  - transfiere los 3 cursos y retira los otros 4 con motivo.
- **Certificados**: borrar los certificados de prueba no tiene API (en producción no se borran). Se hace con un
  `DELETE` acotado en `certificate.certificates` y `certificate_pdfs`, filtrado por `teacher_name`, ejecutado por
  `docker exec` sobre Postgres local. El script se niega a correr si `SISTEMA_URL` no es `localhost` (FR-033).
- **Idempotencia**: antes de cada paso consulta el estado (invitación aceptada, curso ya transferido o ya retirado).
- **Nombres**: los 3 nombres se piden a la usuaria en la tarea correspondiente y se pasan como variables de entorno.

## R-13 Interfaz web

- **Pantallas nuevas**:
  - `/ensena`: explicación del programa, formulario y estado de la solicitud.
  - `/invitacion/[token]`: crear la contraseña o confirmar con la cuenta iniciada.
  - `/direccion/docentes`, con pestañas: Solicitudes, Invitaciones, Docentes (quitar rol) y Historial.
  - Acción «Transferir» en el detalle de curso de la Dirección.
  - En el panel docente, el estado «Cambios en borrador / en revisión».
  - En la revisión de la Dirección, la comparación del borrador con lo publicado y la reproducción de los videos nuevos.
- **Accesibilidad**: axe en modo claro y oscuro (SC-008). En e2e, el fake gateway agrega los endpoints nuevos.

---
description: 'Tareas de la incorporación de docentes (017)'
---

# Tasks: Incorporación de docentes

**Input**: Design documents from `/specs/017-incorporacion-docentes/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: obligatorias (constitución IV). En cada fase, las pruebas se escriben primero y deben fallar antes de
implementar. Cada endpoint nuevo tiene una prueba de integración.

**Organization**: por historia de usuario, en el orden del plan: US7 → US2 → US1 → US3 → US4 → US5 → US6.

**Reglas de trabajo**:
- Rutas relativas a la raíz del repositorio.
- Builds de imágenes **en secuencia**.
- Commits en inglés (Conventional Commits). **Sin push** sin avisar.
- **Antes de T080 (datos demo), detenerse y pedir a la usuaria los nombres de los 3 docentes.**

**Nombres de campos**:

| Prefijo | Tabla | data-model.md |
|---|---|---|
| `TeacherApplication.*` | `auth.teacher_applications` | §1.1 |
| `TeacherInvitation.*` | `auth.teacher_invitations` | §1.2 |
| `CourseDraft.*` | `catalog.course_drafts` | §2.2 |
| `LessonVideo.*` | `catalog.lesson_videos` | §2.3 |
| `Course.*` | `catalog.courses` | §2.4 |

## Format: `[ID] [P?] [Story] Description`

- **[P]**: se puede hacer en paralelo (archivos distintos, sin dependencias pendientes).
- **[Story]**: historia de usuario (US1…US7).

---

## Phase 1: Setup

- [x] T001 Añadir marcadores a `.env.example`: `INVITATION_TTL_DAYS=7` y `REAPPLY_AFTER_DAYS=30`. Los enlaces usan el `PUBLIC_WEB_URL` existente. En `infra/docker-compose.yml`, cablear en auth `CATALOG_BASE_URL` (desde `CATALOG_BASE_URL_INTERNAL`) y en catalog `AUTH_BASE_URL` (desde `AUTH_BASE_URL_INTERNAL`), reutilizando las convenciones existentes.

---

## Phase 2: Foundational (bloquea todas las historias)

> Nota de implementación: las pruebas de contrato cuentan las rutas de cada `openapi.yaml`, así que T002–T004 se
> completan en la fase de cada historia, junto con sus rutas (en esta fase: `profile` con `role`,
> `teachers/{id}/courses` y `coming_soon`). La ruta interna de T008 vive en `lessons.routes.ts`, junto a las demás
> internas de catalog, y consulta directamente `lesson-video-store.ts` (sin caso de uso aparte).

- [x] T002 Actualizar `services/auth/openapi.yaml` con las rutas de contracts/auth-onboarding.md: postulación, invitación, docentes, historial y `profile` con `role`.
  > Los contratos se actualizaron con cada historia (prueba de contrato primero), no en un solo paso al inicio.
- [x] T003 [P] Actualizar `services/catalog/openapi.yaml` con contracts/catalog-courses.md:
  - transferencia, estado y auditoría;
  - borrador (`GET`/`DELETE …/draft`) y diferencias;
  - `include=draft`, `teachers/{id}/courses`;
  - `coming_soon` en los DTO.
- [x] T004 [P] Actualizar `services/purchase/openapi.yaml` con `409 COURSE_NOT_AVAILABLE`, y la descripción de la reproducción en `services/progress/openapi.yaml` (borrador para el dueño y la Dirección; inscritos en cursos retirados), según contracts/other-services.md.
- [x] T005 Migración de auth `services/auth/prisma/migrations/20261217000000_teacher_onboarding/` y modelos en `services/auth/prisma/schema.prisma`:
  - Tabla de data-model.md §1.1, con `TeacherApplication.specialty`, `.bio`, `.profileUrl`, `.proposedTitle`, `.proposedSummary`, `.status` (enum), `.rejectionReason` (CHECK: obligatorio solo si `rejected`), `.decidedBy`, `.decidedAt`, más el índice único parcial `(user_id) WHERE status='pending'`.
  - Tabla de §1.2, con `TeacherInvitation.email`, `.name`, `.tokenHash` (unique), `.status` (enum), `.expiresAt`, `.invitedBy`, `.resendCount`, `.lastSentAt`, `.acceptedUserId`, `.acceptedAt`, `.revokedAt`, más el índice único parcial `(email) WHERE status='pending'`.
  - `role_changes.source` (§1.3), con `manual` por defecto.
  - `REVOKE UPDATE, DELETE ON auth.security_events FROM current_user`.
- [x] T006 [P] Migración de catalog `services/catalog/prisma/migrations/20261217000000_course_drafts_coming_soon/` y modelos:
  - `coming_soon` en `CourseStatus` (§2.1).
  - Tabla `course_drafts` con `CourseDraft.courseId` (PK, FK en cascada), `.content` (jsonb), `.status` (enum `course_draft_status`), `.baseVersion`, `.lastRejectionReason` (≤ 500), `.createdBy`, `.updatedAt` (§2.2).
  - `LessonVideo.staged` (boolean, por defecto `false`); quitar la FK `lesson_videos.lesson_id` (§2.3).
  - `REVOKE UPDATE, DELETE ON catalog.audit_log FROM current_user` (§2.5).
- [x] T007 Prueba de integración, que debe fallar primero, en `services/auth/tests/integration/internal-profile.test.ts`: `GET /internal/users/{id}/profile` devuelve `role`. Luego implementarlo en `services/auth/src/http/routes/internal.routes.ts`.
- [x] T008 [P] Prueba de integración en `services/catalog/tests/integration/internal-teacher-courses.test.ts`:
  - `GET /internal/teachers/{id}/courses?status=…` filtra por estados;
  - sin token interno responde 401;
  - nginx la oculta, cubierto por `gateway-internal.test.ts`.

  Luego implementarlo en `services/catalog/src/http/routes/internal.routes.ts` y en el caso de uso `services/catalog/src/application/use-cases/internal/list-teacher-courses.ts`.
- [x] T009 [P] Puerto `TeacherDirectory` en `services/catalog/src/application/ports/teacher-directory.ts`, con su adaptador `services/catalog/src/infrastructure/auth/http-teacher-directory.ts` (perfil con `role`, 503 si falla) y un fake en `services/catalog/tests/support/`. Prueba unitaria del adaptador con `fetch` simulado.
- [x] T010 [P] Puerto `CatalogTeacherCourses` en `services/auth/src/application/ports/catalog-teacher-courses.ts`, con su adaptador `services/auth/src/infrastructure/catalog/http-catalog-teacher-courses.ts` y un fake. Prueba unitaria del adaptador.

**Checkpoint**: los contratos están actualizados, las migraciones se aplican en Testcontainers y las APIs internas
responden.

---

## Phase 3: User Story 7 - Ningún cambio se publica sin la Dirección (P1)

**Goal**: los cambios a un curso publicado (texto, términos, temario y videos) quedan en un borrador hasta que la
Dirección los aprueba.

**Independent Test**: quickstart §5.

### Tests (primero, deben fallar)

- [x] T011 [P] [US7] Pruebas unitarias de dominio en `services/catalog/tests/unit/domain/course-draft.test.ts`:
  - construir `CourseDraft.content` desde lo vivo;
  - aplicar ediciones de datos, términos y temario conservando los ids;
  - validar la completitud de FR-014;
  - transiciones de `CourseDraft.status`.
- [x] T012 [P] [US7] Pruebas unitarias en `services/catalog/tests/unit/domain/course-diff.test.ts`:
  - campos cambiados;
  - secciones y clases agregadas, quitadas, movidas y renombradas;
  - `videoChanged`.
- [x] T013 [P] [US7] Pruebas unitarias de casos de uso en `services/catalog/tests/unit/application/course-draft-flow.test.ts`:
  - `update-course` y `replace-syllabus` sobre un curso `published` no tocan lo vivo y crean o actualizan el borrador;
  - `submit` crea `Submission kind=change` con `proposed = content`;
  - `withdraw`, `discard` y `approve` aplican en una transacción y borran el borrador;
  - `reject` guarda el motivo y vuelve a `editing`;
  - un borrador `in_review` no se puede editar (409).
- [x] T014 [P] [US7] Prueba unitaria en `services/catalog/tests/unit/application/video-staged.test.ts`. Cuando el video de un curso vivo queda `ready`:
  - marca `LessonVideo.staged=true`;
  - guarda el `videoId` en el borrador;
  - no toca `lessons.stream_video_uid`;
  - emite `lesson.video.staged`.

  Al aprobar se emiten `lesson.video.ready` del nuevo y `lesson.video.removed` del reemplazado. Se acepta subir video a una clase que solo existe en el borrador.

  > Hecho con un ajuste: al reemplazar un video se emite solo `lesson.video.ready` con `replacedVideoId`. `lesson.video.removed` queda para clases quitadas o que se quedan sin video, porque ai-assistant borra por `lessonId` al recibirlo y se llevaría los subtítulos del video nuevo.
- [x] T015 [US7] Prueba de integración en `services/catalog/tests/integration/course-draft.test.ts`. Recorre el flujo completo contra Postgres:
  - el público, `GET /courses/{slug}` y el temario interno sin `include` siguen iguales hasta aprobar;
  - `include=draft` devuelve el borrador;
  - `GET /director/submissions/{id}/diff`;
  - aprobar y rechazar;
  - un docente no dueño recibe 403;
  - ninguna vía de docente cambia el estado a `published` (FR-040);
  - las clases quitadas no borran datos de otros servicios.
- [x] T016 [P] [US7] Prueba unitaria e integración en ai-assistant, `services/ai-assistant/tests/unit/application/transcribe-lesson.test.ts` y `tests/integration/captions.test.ts`:
  - `lesson.video.staged` crea VTT `ready`, sin `lesson_transcripts` ni chunks;
  - un `ready` posterior del mismo `videoId` ingiere el RAG sin volver a transcribir.
- [x] T017 [P] [US7] Prueba unitaria en progress, `services/progress/tests/unit/application/use-cases.test.ts`:
  - el docente dueño y la Dirección piden el temario con `include=draft` y `fresh`, y reproducen el video `staged`;
  - el alumno recibe el video vivo.

### Implementation

- [x] T018 [US7] Dominio `services/catalog/src/domain/course-draft.ts`: documento `CourseDraft.content` con esquema zod, operaciones y validaciones.
- [x] T019 [P] [US7] Dominio `services/catalog/src/domain/course-diff.ts`.
- [x] T020 [US7] Puerto `CourseDraftRepository` y adaptador Prisma `services/catalog/src/infrastructure/prisma/course-draft-repository.ts`. El adaptador aplica el borrador a `sections` y `lessons` en una transacción, con upsert por id y borrado de lo quitado, y aumenta `Course.version` en 1.
  > Hecho como `CourseDraftWriter` (`Tx.drafts`) dentro de `infrastructure/prisma/unit-of-work.ts`; la aplicación del borrador vive en `application/use-cases/director/apply-draft.ts`.
- [x] T021 [US7] Adaptar los casos de uso del docente para cursos `published` o `coming_soon`, en `services/catalog/src/application/use-cases/teacher/{update-course,replace-syllabus,submit-course,withdraw-submission,get-my-course}.ts`. Agregar `discard-draft.ts` y `get-draft.ts`. Quitar las ediciones inmediatas de FR-013 de la spec 002.
- [x] T022 [US7] Adaptar `services/catalog/src/application/use-cases/director/{approve-submission,reject-submission,get-course-as-director}.ts` para aplicar o rechazar el borrador, emitir los eventos de video al aprobar y registrar la auditoría. Agregar `get-submission-diff.ts`.
- [x] T023 [US7] Adaptar el video, `services/catalog/src/application/use-cases/video/{upload,jobs}.ts`:
  - validar la clase en lo vivo o en el borrador;
  - en cursos vivos, marcar `staged` y emitir `lesson.video.staged`;
  - limpiar a los 7 días los videos de borradores rechazados o descartados.
- [x] T024 [US7] Temario interno `include=draft` en `services/catalog/src/application/use-cases/…/internal-outline` y su ruta. Rutas HTTP nuevas `GET`/`DELETE /teacher/courses/{id}/draft` y `GET /director/submissions/{id}/diff`, con validación zod.
- [x] T025 [US7] Actualizar las pruebas existentes de catalog que esperaban publicación inmediata de texto o temario (spec 002 FR-013), dejando constancia en el commit.
  > Actualizadas: `teacher-course`, `replace-syllabus` (unidad) y `teacher-routes`, `publication-flow`, `spanish-messages`, `video-upload-routes` (integración; esta última usa un curso aún no publicado, el flujo vivo está en `course-draft`).
- [x] T026 [P] [US7] ai-assistant: manejar `lesson.video.staged` en `services/ai-assistant/src/application/use-cases/catalog-events.ts` y `transcribe-lesson.ts`. Reutilizar la transcripción al recibir `ready`. El estado de subtítulos de los videos `staged` usa `include=draft`.
- [x] T027 [P] [US7] progress: `OutlineOptions.draft` en `services/progress/src/application/ports/index.ts`, `include=draft` en `http-outline-source.ts` (con su propia clave de caché de 30 s) y la rama del dueño o la Dirección en `playback.ts`.
- [x] T028 [US7] Web:
  - aviso «Estás editando una versión en borrador: los alumnos ven la publicada» y enviar, retirar o descartar, en `apps/web/src/components/TeacherPages.tsx` (`DraftBanner`);
  - comparación de cambios y reproducción de los videos nuevos en la revisión, `apps/web/src/components/DirectorPages.tsx` (`SubmissionDiff`);
  - tipos en `apps/web/src/lib/types.ts`;
  - fake gateway `apps/web/e2e/fake-gateway.mjs`.
- [x] T029 [US7] e2e `apps/web/e2e/revision-cambios.spec.ts`. El docente cambia la descripción, agrega una clase y reemplaza un video. El alumno sigue viendo lo anterior. La Dirección ve las diferencias, reproduce y aprueba, y entonces el alumno ve lo nuevo. Un rechazo muestra el motivo. Incluye axe en modo claro y oscuro. Ajustar las e2e existentes afectadas.
  > El fake gateway no simula la vista pública del alumno: el e2e cubre borrador, revisión con diferencias y video, rechazo con motivo, descarte y aprobación; «el alumno ve lo anterior y luego lo nuevo» queda probado en la integración de catalog (`course-draft`, `publication-flow`).

**Checkpoint**: unidad, integración y e2e de catalog, progress, ai-assistant y web en verde. Commit por servicio y
resumen de la fase.

---

## Phase 4: User Story 2 - Invitar directamente a un docente y quitar el rol (P1)

**Goal**: la Dirección invita, reenvía, revoca y quita el rol; el invitado acepta y queda como docente.

**Independent Test**: quickstart §2 y §3.

### Tests (primero)

- [x] T030 [P] [US2] Pruebas unitarias de dominio en `services/auth/tests/unit/domain/teacher-invitation.test.ts`:
  - estado efectivo según `TeacherInvitation.expiresAt`;
  - transiciones de `TeacherInvitation.status`;
  - el reenvío renueva `TeacherInvitation.tokenHash` y `.expiresAt`;
  - validación de nombre y correo.
- [x] T031 [P] [US2] Pruebas unitarias de casos de uso en `services/auth/tests/unit/application/teacher-invitations.test.ts`:
  - invitar, rechazando un duplicado o un correo que ya es docente o Dirección;
  - aceptar sin cuenta (crea la cuenta docente verificada y abre la sesión) y con cuenta (correo igual; si no, `INVITATION_EMAIL_MISMATCH`);
  - un token usado, vencido o revocado responde 410;
  - el correo `teacher_invitation` no lleva el token en los logs;
  - el cambio de rol usa `source=invitation`;
  - aceptar cierra la solicitud pendiente como `approved_by_invitation`;
  - auditoría.
- [x] T032 [P] [US2] Pruebas unitarias en `services/auth/tests/unit/application/remove-teacher-role.test.ts`:
  - 409 `TEACHER_HAS_ACTIVE_COURSES` con la lista;
  - 503 si el catálogo falla;
  - si procede: pasa a `student`, revoca las sesiones y registra `teacher_role.removed`;
  - `PUT /users/{id}/role` aplica la misma validación.
- [x] T033 [US2] Prueba de integración en `services/auth/tests/integration/teacher-invitations.test.ts`:
  - recorre todos los endpoints de invitación y de docentes;
  - un uso concurrente del mismo token: solo uno gana;
  - límite de 10 intentos cada 15 min (429);
  - solo la Dirección (403 para alumno y docente);
  - el stream `notifications:email` recibe el mensaje.
- [x] T034 [P] [US2] Prueba unitaria de plantillas en `services/notification-worker/tests/unit/domain/templates.test.ts`: `teacher_invitation` en español, con quién invita, el enlace y la fecha de vencimiento.

### Implementation

- [x] T035 [US2] Dominio `services/auth/src/domain/teacher-invitation.ts`. Puerto y adaptador Prisma `teacher-invitation-repository.ts`, con consumo atómico `WHERE status='pending' AND expires_at > now()`.
- [x] T036 [US2] Casos de uso en `services/auth/src/application/use-cases/teacher-onboarding/{invite,resend,revoke,get-invitation,accept-invitation,list-invitations,list-teachers,remove-teacher-role}.ts`. Ampliar `change-role.ts` con `source` y la validación de cursos activos.
  > Agrupados en `teacher-onboarding/{invitations,accept-invitation,teachers}.ts`. La apertura de sesión se extrajo de `login.ts` como `openSession`. Al quitar el rol o aceptar con una cuenta existente se cierran sus sesiones con el motivo nuevo `role_changed` (migración `20261218000000_session_end_role_changed`).
- [x] T037 [US2] Ampliar `EmailMessage` en `services/auth/src/application/ports/email-sender.ts` y `redis-stream-email-sender.ts` con los nuevos `type` y campos opcionales.
- [x] T038 [US2] Rutas `services/auth/src/http/routes/{teacher-invitations,director-teachers}.routes.ts`, con esquemas zod en `http/schemas/` y el limitador de Redis. Cablear en `container.ts`.
- [x] T039 [P] [US2] Plantilla `teacher_invitation` en `services/notification-worker/src/domain/templates.ts` y en el planner.
- [x] T040 [P] [US2] Trabajo diario de vencimiento en `services/auth/src/application/use-cases/teacher-onboarding/expire-invitations.ts`: marca `expired` y registra `teacher_invitation.expired`. Se programa con el patrón de trabajos existente de auth, por ejemplo `reconcile-expired-sessions`. Prueba unitaria.
  > `expireInvitations` vive en `teacher-onboarding/invitations.ts`. auth no tenía trabajos programados: `infrastructure/jobs/daily-job.ts` revisa cada hora y un candado `SET NX EX` de 23 h en Redis hace que corra una vez al día entre réplicas.
- [x] T041 [US2] Web:
  - página `apps/web/src/app/invitacion/[token]/page.tsx`: crear contraseña, o confirmar con la cuenta iniciada, y mensajes de vencida, usada o revocada;
  - `apps/web/src/app/direccion/docentes/page.tsx` con las pestañas Invitaciones y Docentes (quitar rol, con la lista de cursos si hay 409), en `components/DirectorTeachers.tsx`;
  - enlace en la navegación de la Dirección;
  - fake gateway.
- [x] T042 [US2] e2e `apps/web/e2e/incorporacion.spec.ts`, parte de invitación: invitar, aceptar, reusar el enlace (error), revocar, reenviar, y quitar el rol con y sin cursos activos. Incluye axe.

**Checkpoint**: auth, notification-worker y web en verde. Commits y resumen.

---

## Phase 5: User Story 1 - Postular para enseñar (P1)

**Goal**: «Enseña en EIS-UNSCH» con aprobación o rechazo y correo de aviso.

**Independent Test**: quickstart §1.

### Tests (primero)

- [x] T043 [P] [US1] Pruebas unitarias de dominio en `services/auth/tests/unit/domain/teacher-application.test.ts`:
  - límites de `TeacherApplication.specialty`, `.bio`, `.proposedTitle` y `.proposedSummary`;
  - `TeacherApplication.profileUrl`: solo `https`, máx. 300; rechaza `javascript:` y `http:`;
  - regla de reintento a 30 días;
  - transiciones de `TeacherApplication.status`.
- [x] T044 [P] [US1] Pruebas unitarias en `services/auth/tests/unit/application/teacher-applications.test.ts`:
  - postular siendo alumno (un docente recibe 403; una pendiente da 409; un reintento temprano da 409 con `canApplyAt`);
  - aprobar: cambia el rol con `source=application`, envía el correo y registra la auditoría;
  - rechazar: motivo de 10–500 caracteres y correo;
  - una segunda decisión responde 409 `APPLICATION_ALREADY_DECIDED`;
  - aprobar a quien ya es docente no cambia nada.
- [x] T045 [US1] Prueba de integración en `services/auth/tests/integration/teacher-applications.test.ts`:
  - todos los endpoints, con roles (403);
  - el índice único parcial ante dos envíos concurrentes;
  - dos decisiones simultáneas: solo una gana.
- [x] T046 [P] [US1] Pruebas unitarias de las plantillas `teacher_application_approved` y `teacher_application_rejected`, en `services/notification-worker/tests/unit/domain/templates.test.ts`.
  > Hechas junto con US2 (commit de notification-worker).

### Implementation

- [x] T047 [US1] Dominio `services/auth/src/domain/teacher-application.ts`. Puerto y adaptador Prisma `teacher-application-repository.ts`.
- [x] T048 [US1] Casos de uso `services/auth/src/application/use-cases/teacher-onboarding/{submit-application,get-my-application,list-applications,approve-application,reject-application}.ts`.
  > Agrupados en `teacher-onboarding/applications.ts`. `POST /teacher-applications` responde 403 `ALREADY_TEACHER` (la invitación usa 409). Aprobar no cierra sesiones: `refresh` relee el rol.
- [x] T049 [US1] Rutas `services/auth/src/http/routes/teacher-applications.routes.ts`, con esquemas zod y cableado.
- [x] T050 [P] [US1] Plantillas de aprobación y rechazo en `services/notification-worker/src/domain/templates.ts`.
- [x] T051 [US1] Web:
  - `apps/web/src/app/ensena/page.tsx`: explicación del programa; formulario con sesión; estado y motivo; ingresar o registrarse sin sesión;
  - enlace «Enseña en EIS-UNSCH» en el encabezado o pie;
  - pestaña Solicitudes en `DirectorTeachers.tsx`;
  - fake gateway.
- [x] T052 [US1] e2e en `apps/web/e2e/incorporacion.spec.ts`, parte de postulación: postular, aprobar (el alumno ve el panel docente), y rechazar con motivo visible. Incluye axe.

**Checkpoint**: verde. Commits y resumen.

---

## Phase 6: User Story 3 - Transferir un curso (P2)

**Goal**: la Dirección transfiere un curso conservando todo.

**Independent Test**: quickstart §4.

### Tests (primero)

- [x] T053 [P] [US3] Pruebas unitarias en `services/catalog/tests/unit/application/transfer-course.test.ts`:
  - 409 `SAME_TEACHER`, 422 `TARGET_NOT_TEACHER` y 503;
  - si procede: cambia `Course.teacherId` y `Course.teacherName`, aumenta `Course.version`;
  - registra `course.transferred` en auditoría y outbox;
  - invalida la caché;
  - el borrador y las revisiones pendientes pasan con el curso.
- [x] T054 [US3] Prueba de integración en `services/catalog/tests/integration/transfer-course.test.ts`:
  > La subida en procesamiento no cambia con la transferencia: los videos se asocian a la clase y no al docente; la prueba verifica que las clases y sus videos siguen en el curso.
  - el detalle público y la búsqueda por el nombre nuevo (`search_vector`) lo encuentran;
  - el docente anterior recibe 403 o 404 en editar y en videos; el nuevo lo administra;
  - las inscripciones y reseñas siguen intactas;
  - una subida de video ya completada y en procesamiento termina `ready` en el curso transferido (US3, escenario 6);
  - solo la Dirección.
- [x] T055 [P] [US3] Prueba unitaria en progress: tras la transferencia, el docente anterior no reproduce ni ve las estadísticas (temario `fresh`), el nuevo sí las ve y el alumno sigue reproduciendo (FR-020, FR-021).

### Implementation

- [x] T056 [US3] `services/catalog/src/application/use-cases/director/transfer-course.ts` y la ruta `POST /director/courses/{id}/transfer`, con zod.
  > Se agregó `GET /director/courses` (todos los cursos con su docente, filtro por estado y texto) para que la Dirección encuentre el curso. La base de auth sale del origen de `AUTH_JWKS_URL` (o `AUTH_BASE_URL`). El adaptador de auth responde `AUTH_UNAVAILABLE` (503).
- [x] T057 [US3] progress: en la rama docente de `playback.ts` y en `stats.ts`, usar siempre el temario `fresh` (R-06).
  > La reproducción del docente ya usaba el temario fresco desde US7; se agregó en `stats.ts`.
- [x] T058 [US3] Web: acción «Transferir» con un selector de docentes (`GET /auth/director/teachers`) en el detalle de curso de `DirectorPages.tsx`, y fake gateway.
  > Páginas nuevas `/direccion/cursos` y `/direccion/cursos/[id]` (no existía un detalle de curso de la Dirección).
- [x] T059 [US3] e2e `apps/web/e2e/incorporacion.spec.ts`, transferencia: el catálogo muestra el nuevo nombre, el alumno conserva su progreso y el docente anterior ya no ve el curso.
  > El catálogo público se actualiza por la caché de Next en el e2e; el nombre nuevo en el catálogo lo cubre la integración de catalog (T054). El progreso del alumno lo cubre T055.

**Checkpoint**: verde. Commits y resumen.

---

## Phase 7: User Story 4 - Auditoría (P2)

**Goal**: el historial de incorporación es consultable y de solo anexar.

**Independent Test**: quickstart §7.

- [x] T060 [P] [US4] Prueba de integración en `services/auth/tests/integration/onboarding-events.test.ts`:
  > El `REVOKE … FROM CURRENT_USER` no alcanza cuando la aplicación se conecta como superusuario (Postgres local y Testcontainers): las migraciones `20261219000000_*_append_only` agregan un disparador que rechaza `UPDATE` y `DELETE` para cualquier rol. La prueba lo verifica en auth y catalog.
  - `GET /director/onboarding-events` filtra por persona y tipo, pagina de 20 en 20 y ordena de la más reciente a la más antigua;
  - un `UPDATE` o `DELETE` sobre `auth.security_events` con el usuario de la aplicación falla (FR-024);
  - 403 para quien no es Dirección.
- [x] T061 [P] [US4] Prueba de integración en `services/catalog/tests/integration/director-audit.test.ts`: `GET /director/audit` con filtros, y el `REVOKE` sobre `catalog.audit_log` hace fallar `UPDATE` y `DELETE`.
- [x] T062 [US4] Implementar `services/auth/src/application/use-cases/teacher-onboarding/list-onboarding-events.ts` con su ruta, y `services/catalog/src/application/use-cases/director/list-audit.ts` con su ruta.
  > `listOnboardingEvents` vive en `teacher-onboarding/onboarding-events.ts`; `userId` filtra donde la persona es destino o quien actuó. En catalog, `teacherId` incluye las transferencias donde fue el anterior o el nuevo.
- [x] T063 [US4] Web: pestaña Historial en `DirectorTeachers.tsx`, con sub-pestañas Docentes y Cursos y filtros. Fake gateway y e2e con axe.

**Checkpoint**: verde. Commits y resumen.

---

## Phase 8: User Story 5 - «Próximamente» y retiro de cursos (P3, FR-041)

**Goal**: la Dirección marca un curso «Próximamente», lo publica o lo retira; los compradores conservan el acceso.

**Independent Test**: quickstart §6.

### Tests (primero)

- [x] T064 [P] [US5] Pruebas unitarias en `services/catalog/tests/unit/domain/course-status.test.ts`: transiciones permitidas de §2.1, todas solo para la Dirección.
- [x] T065 [US5] Prueba de integración en `services/catalog/tests/integration/course-status.test.ts`:
  - aprobar con `as: coming_soon`;
  - `POST /director/courses/{id}/status` con `publish`, `coming_soon` y `retire` (motivo obligatorio y auditoría);
  - el listado y el detalle públicos incluyen `coming_soon` con `available: false`;
  - un retirado no aparece;
  - un docente recibe 403.
- [x] T066 [P] [US5] Prueba en purchase, `services/purchase/tests/…`: el checkout y la inscripción gratuita de un curso `coming_soon` o `draft` responden 409 `COURSE_NOT_AVAILABLE`.
- [x] T067 [P] [US5] Prueba en progress: un alumno inscrito en un curso retirado (`draft`) conserva el temario, la reproducción y el avance; uno no inscrito recibe 404.
  > Quien no tiene acceso recibe 403 `NO_ACCESS` al reproducir (como antes) y 404 al pedir el avance. Con acceso también se conserva un curso devuelto a «Próximamente» (no solo `draft`), para no quitar a nadie lo que ya compró.

### Implementation

- [x] T068 [US5] Dominio `services/catalog/src/domain/course-status.ts` y casos de uso `change-course-status.ts` y `approve-submission` (`as`). Ajustar los listados públicos y la caché para `coming_soon`.
- [x] T069 [P] [US5] purchase: validar `status` en `services/purchase/src/infrastructure/catalog/http-course-directory.ts` y en el caso de uso de checkout.
- [x] T070 [P] [US5] progress: acceso de los inscritos a cursos retirados en `playback.ts`, en el temario y en el avance, vía `include=unpublished`.
- [x] T071 [US5] Web:
  > Además: «Autorizar como «Próximamente»» en la revisión (solo primer envío) y `/comprar/{slug}` muestra un aviso en lugar del pago. En e2e el curso «Próximamente» (`curso-12`) lo es desde el inicio, porque las páginas públicas quedan en caché.
  - etiqueta «Próximamente» sin botón de compra en el catálogo y en el detalle;
  - botones «Publicar», «Próximamente» y «Retirar del catálogo» (con motivo) en el detalle de la Dirección;
  - fake gateway.
- [x] T072 [US5] e2e `apps/web/e2e/proximamente.spec.ts`: la etiqueta, la ausencia de compra, publicar y retirar. Incluye axe.

**Checkpoint**: verde. Commits y resumen.

---

## Phase 9: User Story 6 - Datos demo locales (P2)

**⚠️ Antes de empezar: detenerse y pedir a la usuaria los nombres de los 3 docentes (FR-029).**

- [x] T080 [US6] Script `scripts/demo/fase-a-docentes.mjs`, que usa solo la API pública y Mailpit:
  - se niega a correr si la URL no es `localhost`;
  - invita a los 3 docentes con `DEMO_TEACHER_{1,2,3}_NAME` y `DEMO_TEACHER_PASSWORD` (sin secretos en el repositorio);
  - acepta las invitaciones;
  - transfiere SQL → 1, Redes → 2 y Python → 3;
  - retira los 4 cursos restantes de Rosa Tineo con motivo;
  - es idempotente.
- [x] T081 [US6] Borrado local de los 2 certificados de prueba con el nombre de Rosa Tineo, en `certificate.certificates` y `certificate_pdfs`, dentro del mismo script vía `docker exec` sobre Postgres local, acotado por `teacher_name` (FR-032).
- [x] T082 [US6] Verificación en `apps/web/e2e/sistema/demo-fase-a.spec.ts`:
  - el catálogo muestra exactamente 3 cursos con 3 docentes distintos;
  - «Rosa Tineo» no aparece en el catálogo, los detalles, las clases, el asistente ni la verificación de certificados (SC-007);
  - una segunda ejecución del script no cambia nada.

---

## Phase 10: Polish

- [x] T090 [P] `docs/adr/ADR-025-incorporacion-docentes-y-revision-de-cambios.md`: postulación e invitación en auth; borrador de cursos vivos que reemplaza FR-013 de la spec 002; `staged`; auditoría de solo anexar.
- [x] T091 [P] READMEs de auth, catalog, progress, ai-assistant y web con los flujos nuevos y las variables.
- [x] T092 Ampliar la e2e de sistema de 015 (`apps/web/e2e/sistema/video.spec.ts`): reemplazar el video de un curso publicado. El alumno sigue viendo el anterior hasta que la Dirección aprueba.
- [ ] T093 Rebuild en secuencia de auth, catalog, purchase, progress, ai-assistant, notification-worker y web. Aplicar las migraciones locales y correr quickstart §1–§7.
- [ ] T094 `pnpm lint`, `pnpm typecheck` y `pnpm format` en verde; cobertura ≥ 70 % en `domain` y `application` de auth y catalog.

---

## Dependencies & Execution Order

- Setup (T001) → Foundational (T002–T010) → historias.
- **US7** (Phase 3) va primero: cambia la edición en la que se apoyan US3 y US6.
- **US2** (Phase 4) es independiente de US7, salvo T032, que usa T008.
- **US1** (Phase 5) depende de US2 solo en `approved_by_invitation` (T031) y en `DirectorTeachers.tsx`.
- **US3** (Phase 6) necesita docentes (US2) y T009.
- **US4** (Phase 7): los eventos se registran en cada fase; aquí van la consulta y la interfaz.
- **US5** (Phase 8) es independiente después de la fase 2. FR-041 (retiro) la necesita US6.
- **US6** (Phase 9) depende de US2, US3 y US5 (retiro). **Pausa para pedir los nombres.**
- **Polish** al final.

## Parallel Opportunities

- En la fase 2: T003, T004 y T006, y T008, T009 y T010.
- En US7: T011, T012, T013, T014, T016 y T017 (pruebas); T019, T026 y T027.
- En US2: T030, T031, T032 y T034; T039 y T040.
- En US5: T066 y T067; T069 y T070.

## Implementation Strategy

- **MVP**: Foundational + US7 + US2. Con eso, ningún cambio llega a los alumnos sin la Dirección y la Dirección ya
  puede incorporar docentes por invitación.
- Luego US1, US3, US4 y US5, una fase por vez, con commits por servicio y un resumen corto.
- US6 solo después de recibir los nombres.

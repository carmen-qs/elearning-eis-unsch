# Data Model: Incorporación de docentes (017)

Cada servicio usa su propio esquema (principio VI). Las migraciones son SQL versionado en `services/<svc>/prisma/migrations/`.

## 1. Esquema `auth`

### 1.1 `teacher_applications` (nueva)

| Campo | Tipo | Reglas |
|---|---|---|
| `id` | uuid PK | |
| `user_id` | uuid FK → `users.id` | |
| `specialty` | varchar(120) | 3–120 caracteres, sin espacios al inicio ni al final (FR-002) |
| `bio` | varchar(2000) | 50–2 000 (FR-002) |
| `profile_url` | varchar(300) | URL `https://` válida, máx. 300 (FR-002); otros esquemas se rechazan |
| `proposed_title` | varchar(120) | 5–120 (FR-002) |
| `proposed_summary` | varchar(1000) | 20–1 000 (FR-002) |
| `status` | enum `teacher_application_status` | `pending`, `approved`, `rejected`, `approved_by_invitation` |
| `rejection_reason` | varchar(500) null | 10–500, obligatorio si `status = rejected` (FR-005), nulo en otro caso (CHECK) |
| `decided_by` | uuid null | cuenta de la Dirección; nulo si `pending` |
| `decided_at` | timestamptz null | |
| `created_at` | timestamptz | `now()` |

- Índice único parcial `(user_id) WHERE status = 'pending'`: como máximo una solicitud pendiente (FR-003).
- Índice `(status, created_at)` para la bandeja de la Dirección, de la más antigua a la más reciente (FR-005).
- **Regla de reintento**: se puede postular de nuevo si la última solicitud `rejected` tiene `decided_at` de hace
  ≥ 30 días (`REAPPLY_AFTER_DAYS`, FR-003).
- **Transiciones**: `pending → approved | rejected | approved_by_invitation`. Una solicitud resuelta no cambia más
  (FR-007): la actualización usa `WHERE status = 'pending'`, así la segunda decisión no afecta ninguna fila y responde
  409 `APPLICATION_ALREADY_DECIDED`.

### 1.2 `teacher_invitations` (nueva)

| Campo | Tipo | Reglas |
|---|---|---|
| `id` | uuid PK | |
| `email` | varchar(254) | normalizado con `email-normalizer` |
| `name` | varchar(120) | 2–120 |
| `token_hash` | char(64) unique | SHA-256 del token; el token en claro nunca se guarda (FR-010) |
| `status` | enum `teacher_invitation_status` | `pending`, `accepted`, `revoked`, `expired` |
| `expires_at` | timestamptz | creación o reenvío + 7 días (FR-008) |
| `invited_by` | uuid | Dirección |
| `resend_count` | int | ≥ 0 |
| `last_sent_at` | timestamptz | |
| `accepted_user_id` | uuid null | cuenta que aceptó |
| `accepted_at` / `revoked_at` | timestamptz null | |
| `created_at` | timestamptz | |

- Índice único parcial `(email) WHERE status = 'pending'`: no hay invitaciones duplicadas (FR-012).
- **Estado efectivo**: si está `pending` y `expires_at ≤ now()`, se muestra `expired` aunque el trabajo diario aún no la
  haya marcado.
- **Transiciones**:
  - `pending → accepted | revoked | expired`.
  - Reenviar: `pending | expired → pending`, con un `token_hash` y un `expires_at` nuevos.

### 1.3 Existentes, ampliadas

- `role_changes`: nueva columna `source` (`manual`, `application`, `invitation`, `removal`).
- `security_events.type`: nuevos valores (texto libre, varchar 40):
  - `teacher_application.submitted`, `teacher_application.approved`, `teacher_application.rejected`;
  - `teacher_invitation.created`, `teacher_invitation.resent`, `teacher_invitation.revoked`,
    `teacher_invitation.accepted`, `teacher_invitation.expired`;
  - `teacher_role.removed`.
  - `metadata` lleva `actorId`, `targetUserId` o `email`, y el `reason` cuando corresponde.
- **Solo anexar (FR-024)**: `REVOKE UPDATE, DELETE ON auth.security_events FROM <rol de la app>`. El rol se lee de
  `current_user` en la migración, así sirve en local y en AWS.

## 2. Esquema `catalog`

### 2.1 `CourseStatus` (enum existente)

- Se agrega `coming_soon`. Estados resultantes: `draft`, `in_review`, `published`, `coming_soon`, `rejected`.
- **Transiciones nuevas, solo por la Dirección (FR-040)**:

| Desde | Hacia | Cuándo |
|---|---|---|
| `in_review` | `coming_soon` | al aprobar la primera revisión como «Próximamente» |
| `coming_soon` | `published` | publicar (FR-027) |
| `published` | `coming_soon` | volver a «Próximamente» |
| `published`, `coming_soon` o `in_review` | `draft` | retirar del catálogo, con motivo (FR-041) |

### 2.2 `course_drafts` (nueva): versión en borrador de un curso vivo

| Campo | Tipo | Reglas |
|---|---|---|
| `course_id` | uuid PK, FK → `courses.id` (cascade) | uno por curso (FR-035) |
| `content` | jsonb | documento `CourseDraftContent` (ver abajo) |
| `status` | enum `course_draft_status` | `editing`, `in_review` |
| `base_version` | int | `courses.version` al crear el borrador |
| `last_rejection_reason` | varchar(500) null | motivo del último rechazo (FR-037) |
| `created_by` | uuid | docente |
| `updated_at` | timestamptz | |

`CourseDraftContent`, validado con zod en el borde y en el dominio:

```text
{ title, description, categoryId,
  terms: { modality, priceCents?, accessStart?, accessEnd?, minProgressPct? },
  sections: [ { id, title, lessons: [ { id, title, durationSeconds, videoId|null } ] } ] }
```

- Se crea solo para cursos `published` o `coming_soon`. Al crearse copia el estado vivo.
- Los `id` de secciones y clases nuevas son UUID generados al crearse y se conservan al aprobar.
- **Transiciones**:
  - `editing → in_review`: al enviar, crea `submissions(kind=change, proposed=content)`.
  - `in_review → editing`: al retirar, o al rechazar (se guarda el motivo).
  - Aprobar borra la fila después de aplicar `content` a las tablas vivas.
- Las reglas de completitud de FR-014 (spec 002) se aplican al enviar.

### 2.3 `lesson_videos` (existente, spec 015)

- Se quita la FK `lesson_id → lessons`. La aplicación valida que la clase exista en lo vivo o en el `course_drafts` del
  curso (R-08).
- Nuevo campo `staged` (boolean, por defecto `false`): `true` si quedó `ready` en un borrador y todavía no se aprobó.
- Los videos de un borrador rechazado o descartado se encolan en `video_deletions` 7 días después (R-08).

### 2.4 `courses` (existente)

- `teacher_id` y `teacher_name` cambian al transferir, y `version` aumenta en 1.
- El trigger de `search_vector` ya se dispara con `teacher_name`.

### 2.5 `audit_log` (existente)

- Nuevas acciones:
  - `course.transferred`: `before {teacherId, teacherName}`, `after {teacherId, teacherName}`.
  - `course.retired`: `after {reason}`.
  - `course.status_changed`.
  - `course.draft_submitted`, `course.draft_approved`, `course.draft_rejected`.
- **Solo anexar (FR-024)**: `REVOKE UPDATE, DELETE`.

### 2.6 Eventos del outbox (`catalog:events`)

| Evento | Payload | Consumidores |
|---|---|---|
| `course.transferred` | `courseId, fromTeacherId, toTeacherId, teacherName` | ninguno obligatorio |
| `course.retired` | `courseId, reason` | ninguno obligatorio |
| `lesson.video.staged` | `courseId, lessonId, videoId` | ai-assistant: transcribe sin RAG |
| `lesson.video.ready` / `lesson.video.removed` | sin cambios (spec 015) | se emiten **al aprobar** en cursos vivos |
| `course.change_approved` | sin cambios | notification-worker; ahora cubre todo el contenido |

## 3. Esquema `ai` (ai-assistant)

- Sin cambios de esquema. `lesson_captions` ya se indexa por `video_id`.
- Al recibir `staged`, se transcribe y se guarda el VTT con el estado `ready`, sin crear filas en `lesson_transcripts`
  ni chunks de RAG.
- Al recibir `ready` de un video que ya tiene transcripción, solo se ingiere el RAG.

## 4. Esquemas `purchase`, `progress` y `certificate`

- Sin cambios de esquema.
- purchase rechaza los cursos que no estén `published` (R-09).
- progress acepta cursos `draft` solo para alumnos inscritos (R-09).
- certificate: solo el borrado local de la fase A (R-12).

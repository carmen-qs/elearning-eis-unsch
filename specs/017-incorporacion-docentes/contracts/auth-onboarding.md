# Contrato: auth (postulación, invitación y rol)

Se agrega a `services/auth/openapi.yaml` antes de implementar (principio V). Gateway: `/api/auth/...`.

**Convenciones**
- Errores con `AppError`: `{ error: { code, message, requestId } }`, mensajes en español.
- La sesión es la cookie actual. La Dirección se valida con `requireDirector`.
- La paginación usa un cursor opaco: `?cursor=&limit=20`, respuesta `{ items, nextCursor }`.

## Postulación (US1)

| Método y ruta | Quién | Cuerpo / respuesta | Errores |
|---|---|---|---|
| `GET /teacher-applications/me` | sesión | `200 { application: TeacherApplication \| null, canApplyAt: string \| null }` | 401 |
| `POST /teacher-applications` | sesión, rol `student` | `{ specialty, bio, profileUrl, proposedTitle, proposedSummary }` → `201 TeacherApplication` | 400 `VALIDATION_ERROR`; 403 `ALREADY_TEACHER`; 409 `APPLICATION_PENDING`; 409 `REAPPLY_TOO_SOON` (con `canApplyAt`) |
| `GET /director/teacher-applications?status=pending` | Dirección | `200 { items: TeacherApplicationWithUser[], nextCursor }`, de la más antigua a la más reciente | 401, 403 |
| `POST /director/teacher-applications/{id}/approve` | Dirección | `200 TeacherApplication`; cambia el rol a `teacher` (`source=application`) y envía el correo | 404; 409 `APPLICATION_ALREADY_DECIDED` |
| `POST /director/teacher-applications/{id}/reject` | Dirección | `{ reason }` (10–500) → `200 TeacherApplication` y correo con el motivo | 400; 404; 409 `APPLICATION_ALREADY_DECIDED` |

`TeacherApplication`: `{ id, status, specialty, bio, profileUrl, proposedTitle, proposedSummary, rejectionReason,
createdAt, decidedAt }`. `WithUser` agrega `{ user: { id, name, email } }`.

## Invitación (US2)

| Método y ruta | Quién | Cuerpo / respuesta | Errores |
|---|---|---|---|
| `POST /director/teacher-invitations` | Dirección | `{ name, email }` → `201 TeacherInvitation` y correo | 400; 409 `ALREADY_TEACHER`; 409 `INVITATION_PENDING` |
| `GET /director/teacher-invitations?status=` | Dirección | `200 { items: TeacherInvitation[], nextCursor }` | 401, 403 |
| `POST /director/teacher-invitations/{id}/resend` | Dirección | `200 TeacherInvitation` (token y vencimiento nuevos) | 404; 409 `INVITATION_NOT_RESENDABLE` (aceptada o revocada) |
| `POST /director/teacher-invitations/{id}/revoke` | Dirección | `200 TeacherInvitation` | 404; 409 `INVITATION_NOT_PENDING` |
| `GET /invitations/{token}` | público, máx. 10 cada 15 min por IP | `200 { status: 'pending', name, emailMasked, hasAccount, expiresAt }` | 404 `INVITATION_INVALID`; 410 `INVITATION_EXPIRED` \| `INVITATION_USED` \| `INVITATION_REVOKED`; 429 |
| `POST /invitations/{token}/accept` | público (sin cuenta) o sesión (con cuenta) | sin cuenta: `{ name, password }`; con cuenta: `{}` → `200 { user }`, cookies de sesión nuevas | 400 `WEAK_PASSWORD`; 401 `LOGIN_REQUIRED` (el correo ya tiene cuenta y no hay sesión); 409 `INVITATION_EMAIL_MISMATCH`; 410 (igual que el GET); 429 |

`TeacherInvitation`: `{ id, name, email, status, expiresAt, resendCount, lastSentAt, acceptedAt, revokedAt, createdAt }`,
con `status` efectivo (una pendiente vencida se muestra `expired`).

## Rol Docente (US2)

| Método y ruta | Quién | Cuerpo / respuesta | Errores |
|---|---|---|---|
| `GET /director/teachers?q=` | Dirección | `200 { items: [{ id, name, email, since }], nextCursor }` | 401, 403 |
| `DELETE /director/teachers/{userId}` | Dirección | `200 { user }`; el rol pasa a `student` (`source=removal`) y se revocan las sesiones | 404; 409 `NOT_A_TEACHER`; 409 `TEACHER_HAS_ACTIVE_COURSES` `{ courses: [{ id, title, status }] }`; 503 `CATALOG_UNAVAILABLE` |

El `PUT /users/{userId}/role` existente sigue funcionando, pero no puede quitar `teacher` a quien tiene cursos activos:
aplica la misma validación.

## Historial (US4)

| Método y ruta | Quién | Respuesta |
|---|---|---|
| `GET /director/onboarding-events?userId=&type=&cursor=&limit=20` | Dirección | `200 { items: [{ id, type, actor: {id,name}, target: {id,name,email}, metadata, createdAt }], nextCursor }`, de la más reciente a la más antigua |

## Interno

- `GET /internal/users/{userId}/profile`: la respuesta gana `role` (antes era `{ id, name }`). Lo usa catalog para
  validar el destino de una transferencia.

## Correos (stream `notifications:email`)

- Nuevos `type`:
  - `teacher_invitation`: con `link`, `expiresAt` e `inviterName`.
  - `teacher_application_approved`: con `link` al panel docente.
  - `teacher_application_rejected`: con `reason`.
- Las plantillas, en español, van en `notification-worker`.

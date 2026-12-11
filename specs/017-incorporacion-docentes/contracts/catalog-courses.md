# Contrato: catalog (transferencia, «Próximamente», retiro y revisión de cambios)

Se agrega a `services/catalog/openapi.yaml` antes de implementar. Gateway: `/api/catalog/...`. Los errores siguen el
formato `AppError`.

## Transferencia (US3)

| Método y ruta | Quién | Cuerpo / respuesta | Errores |
|---|---|---|---|
| `POST /director/courses/{courseId}/transfer` | Dirección | `{ teacherId }` → `200 ManagedCourseDto` con el docente nuevo | 404 `NOT_FOUND`; 409 `SAME_TEACHER`; 422 `TARGET_NOT_TEACHER`; 503 `AUTH_UNAVAILABLE` |

Efectos:
- `teacher_id`, `teacher_name`, `version + 1`.
- `audit_log course.transferred` y outbox `course.transferred`.
- Invalidación de las cachés públicas.

## Estado del curso (US5, FR-041)

| Método y ruta | Quién | Cuerpo / respuesta | Errores |
|---|---|---|---|
| `POST /director/submissions/{id}/approve` (existente) | Dirección | cuerpo opcional `{ as: 'published' \| 'coming_soon' }`; por defecto `published` | sin cambios |
| `POST /director/courses/{courseId}/status` | Dirección | `{ action: 'publish' \| 'coming_soon' \| 'retire', reason? }` → `200 ManagedCourseDto`; `reason` (10–500) es obligatorio para `retire` | 409 `INVALID_TRANSITION` |

- Los listados y detalles públicos (`GET /courses`, `GET /courses/{slug}`) devuelven los cursos `published` y
  `coming_soon`, con el campo nuevo `status`.
- Un `coming_soon` no trae `priceCents` comprable. El DTO incluye `available: false`.

## Versión en borrador (US7)

Para cursos `published` o `coming_soon`, los endpoints de edición existentes del docente cambian de efecto (lo vivo no
se toca):

| Método y ruta | Antes | Ahora |
|---|---|---|
| `PATCH /teacher/courses/{courseId}` | texto inmediato; términos en revisión | todo va al borrador; `200 ManagedCourseDto` con `draft: DraftSummary` |
| `PUT /teacher/courses/{courseId}/syllabus` | temario inmediato | al borrador (con ids estables) |
| `POST …/lessons/{lessonId}/video/uploads` y los siguientes | el video queda vivo al estar `ready` | la clase puede existir solo en el borrador; el video queda `staged` y su id se guarda en el borrador |
| `POST /teacher/courses/{courseId}/submit` | solo cursos `draft` o `rejected` | también envía el borrador de un curso vivo (`Submission kind=change`) |
| `POST /teacher/courses/{courseId}/withdraw` | retira la revisión | también aplica al borrador en revisión |

Nuevos:

| Método y ruta | Quién | Respuesta | Errores |
|---|---|---|---|
| `GET /teacher/courses/{courseId}/draft` | docente dueño | `200 { content: CourseDraftContent, status, lastRejectionReason, baseVersion }` o 404 si no hay borrador | 403, 404 |
| `DELETE /teacher/courses/{courseId}/draft` | docente dueño | `204`: descarta el borrador (solo si está `editing`) | 409 `DRAFT_IN_REVIEW` |
| `GET /director/submissions/{id}/diff` | Dirección | `200 { fields: [{ field, before, after }], sections: { added, removed, moved, renamed }, lessons: { added, removed, moved, renamed, videoChanged: [{ lessonId, before, after }] } }` | 404 |

- `ManagedCourseDto` gana `draft: { status, updatedAt, lastRejectionReason } | null` y `status` admite `coming_soon`.
- `SubmissionDto` gana `hasDraftChanges` y un resumen de cambios.

## Interno

| Método y ruta | Quién | Respuesta |
|---|---|---|
| `GET /internal/courses/{courseId}/outline?include=draft` | servicios (`X-Internal-Token`) | el temario del borrador (o lo vivo si no hay), con `videoUid` de los videos `staged` |
| `GET /internal/courses/{courseId}/outline?include=unpublished` (existente) | servicios | ahora también entrega `draft` y `coming_soon`; lo usa progress para inscritos de cursos retirados |
| `GET /internal/teachers/{teacherId}/courses?status=published,in_review,coming_soon` | servicios | `200 { items: [{ id, title, status }] }`; lo usa auth antes de quitar el rol |

## Historial (US4)

| Método y ruta | Quién | Respuesta |
|---|---|---|
| `GET /director/audit?courseId=&actorId=&teacherId=&action=&cursor=&limit=20` | Dirección | `200 { items: [{ id, action, actorId, courseId, courseTitle, before, after, createdAt }], nextCursor }` |

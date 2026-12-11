# Contrato: purchase, progress, ai-assistant, notification-worker y web

## purchase

- El checkout y la inscripción gratuita leen `status` del detalle del curso. Si no es `published`, responden
  `409 COURSE_NOT_AVAILABLE` con el mensaje «Este curso aún no está disponible» (FR-026).
- Se actualiza `openapi.yaml` con el nuevo código de error.

## progress

- **Reproducción** (`GET /progress/courses/{courseId}/lessons/{lessonId}/playback`):
  - Docente dueño y Dirección: temario `include=draft` y `fresh` (≤ 10 s). Así ven los videos `staged` del borrador y
    el docente anterior pierde el acceso en segundos tras una transferencia.
  - Alumno inscrito en un curso `draft` (retirado): se le permite reproducir. Un alumno no inscrito sigue recibiendo
    404.
- **Temario y avance**: aceptan los cursos retirados para alumnos inscritos.
- Sin endpoints nuevos.

## ai-assistant (consumidor de `catalog:events`)

- `lesson.video.staged`: transcribe con el `Transcriber` configurado y guarda el VTT (`lesson_captions.status=ready`),
  sin RAG.
- `lesson.video.ready`: si ya existe la transcripción de ese `videoId`, solo ingiere el RAG; si no, sigue el flujo
  de 015.
- `course.transferred` y `course.retired`: se confirman sin hacer nada.
- El estado de subtítulos para la Dirección y el docente cubre los videos `staged`, vía `include=draft`.

## notification-worker

- **Correos nuevos** (stream `notifications:email`, en español, enviados por Mailpit en local o SES en AWS):

| `type` | Asunto | Contenido |
|---|---|---|
| `teacher_invitation` | «Te invitamos a enseñar en EIS-UNSCH» | quién invita, enlace, vence el `{fecha}` |
| `teacher_application_approved` | «Tu solicitud para enseñar fue aprobada» | enlace al panel docente |
| `teacher_application_rejected` | «Sobre tu solicitud para enseñar en EIS-UNSCH» | el motivo, y que puede volver a postular desde `{fecha}` |

- `course.change_approved` y `course.rejected`: sin cambios; ahora también cubren los borradores de cursos vivos.

## web (`apps/web`)

| Ruta | Quién | Contenido |
|---|---|---|
| `/ensena` | todos | programa; formulario con sesión; estado y motivo |
| `/invitacion/[token]` | público | crear contraseña, o confirmar con la cuenta iniciada; mensajes para vencida, usada o revocada |
| `/direccion/docentes` | Dirección | pestañas Solicitudes · Invitaciones · Docentes · Historial |
| `/direccion/revision` (existente) | Dirección | diferencias de un borrador y reproducción de los videos nuevos |
| detalle de curso de la Dirección | Dirección | «Transferir», «Publicar / Próximamente», «Retirar del catálogo» |
| `/docente/[courseId]` (existente) | docente | aviso «Estás editando una versión en borrador: los alumnos ven la publicada», enviar, retirar o descartar |
| catálogo y detalle | todos | etiqueta «Próximamente» sin botón de compra |
| encabezado y pie | todos | enlace «Enseña en EIS-UNSCH» |

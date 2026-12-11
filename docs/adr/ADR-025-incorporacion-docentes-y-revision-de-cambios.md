# ADR-025: Incorporación de docentes en auth y ningún cambio publicado sin la Dirección

- **Estado**: aprobada
- **Fecha**: 2026-12-11
- **Spec**: [017-incorporacion-docentes](../../specs/017-incorporacion-docentes/spec.md)
- **Reemplaza en parte**: FR-013 de la spec 002 (ediciones inmediatas de un curso publicado)

## Contexto

Hasta la spec 016, el rol docente se asignaba a mano y un docente podía cambiar al instante el título, la
descripción, el temario o el video de un curso ya publicado: los alumnos veían el cambio sin que nadie lo
revisara. La spec 017 pide que una persona pueda postular o ser invitada como docente, que la Dirección
transfiera, publique como «Próximamente» o retire cursos, que todo quede auditado y que **ningún cambio llegue a
los alumnos sin la aprobación de la Dirección**.

## Decisión

- **Postulación e invitación viven en auth** (tablas `teacher_applications` y `teacher_invitations`): auth ya es
  dueño de cuentas, roles, contraseñas y tokens de un solo uso. El enlace de invitación es un token aleatorio de
  32 bytes del que solo se guarda el SHA-256; vence a los 7 días (`INVITATION_TTL_DAYS`) y se consume con un
  `UPDATE … WHERE status = 'pending' AND expires_at > now()`, de modo que un segundo uso no hace nada. Reenviar
  invalida el enlace anterior. Aceptar crea la cuenta verificada con rol `teacher` en una transacción o, si la
  cuenta existe, exige su sesión con el mismo correo y rota la sesión. Quitar el rol se rechaza si el docente tiene
  cursos activos y revoca sus sesiones.
- **Transferencia de cursos** (`POST /catalog/director/courses/{id}/transfer`): solo cambia `teacher_id` y
  `teacher_name`. Videos, subtítulos, RAG, inscripciones, progreso, ventas y certificados cuelgan del `courseId`,
  así que no se mueven.
- **Versión en borrador de los cursos vivos** (`course_drafts`, una por curso): en un curso `published` o
  `coming_soon`, editar datos o temario escribe en un documento JSON con `base_version`; enviarlo crea una revisión
  y aprobarla lo aplica a las tablas vivas en una transacción. Los cursos `draft` o `rejected` se siguen editando
  directo. Esto **reemplaza FR-013 de la spec 002**: ya no hay ediciones inmediatas.
- **Videos `staged`**: un video que queda listo en un curso vivo no toca la clase publicada; va al borrador y emite
  `lesson.video.staged`. ai-assistant lo transcribe (la Dirección revisa con subtítulos) pero no lo ingiere en el
  RAG hasta la aprobación, que emite `lesson.video.ready` y `lesson.video.removed` para el reemplazado. Los alumnos
  siempre reproducen lo vivo; el docente dueño y la Dirección ven el borrador.
- **Estados del catálogo**: nuevo `coming_soon` (visible, sin compra: purchase responde 409
  `COURSE_NOT_AVAILABLE`); la Dirección puede publicar, pasar a «Próximamente» o retirar con motivo (`→ draft`).
  Los alumnos inscritos conservan el acceso a un curso retirado.
- **Auditoría de solo anexar**: `security_events` (auth) y `audit_log` (catalog) registran cada acción con autor,
  afectado y fecha; la Dirección los consulta en un historial con dos pestañas. Se garantiza con **triggers** que
  rechazan `UPDATE` y `DELETE`, no con `REVOKE` como decía el plan: en local y en Testcontainers la aplicación
  se conecta como superusuario y un `REVOKE` no tendría efecto.

## Consecuencias

- Un cambio de contenido tarda lo que tarde la Dirección en revisarlo; a cambio, los alumnos nunca ven contenido
  sin aprobar, ni en la clase ni en las respuestas del asistente.
- Un cambio aprobado llega a la clase de los alumnos en ≤ 5 min (copia del temario en progress). Por eso un video
  que estuvo listo y se reemplaza o se quita se borra del almacenamiento 20 min después (más que esa copia y que la
  URL firmada de 15 min); antes se borraba en la siguiente limpieza y el alumno podía quedar con un enlace roto.
- Cada cambio de rol se nota en ≤ 15 min (vida del JWT de acceso); quitar el rol cierra las sesiones al instante.
- Los datos demo de la fase A se preparan con `scripts/demo/fase-a-docentes.mjs`, solo contra `localhost` y con
  nombres y contraseña por variables de entorno.
- Alternativas descartadas: un servicio `onboarding` aparte, JWT de invitación sin estado (no se puede revocar),
  filas sombra con indicador `draft` en `sections` y `lessons`, y un servicio de auditoría central.

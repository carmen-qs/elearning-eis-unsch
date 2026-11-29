# Eventos de certificate

Consume `progress:events` (grupo `certificate`): `course.completed` `{ userId, courseId, completedAt, progressPct }`.

Publica `certificate:events`: **`certificate.issued`** `{ certificateId, code, userId, courseId, courseTitle, issuedAt }`.

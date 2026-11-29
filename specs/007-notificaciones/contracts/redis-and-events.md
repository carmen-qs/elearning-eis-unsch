# Streams de notification-worker

Consume (grupo `notification-worker`): `notifications:email` (auth), `purchase:events` (`payment.confirmed`,
`enrollment.created`), `certificate:events` (`certificate.issued`), `catalog:events` (`course.published`,
`course.change_approved`, `course.rejected`).

Publica `notifications:dead` (cola de fallidos): `{ stream, id, type, reason, attempts, failedAt }` — nunca enlaces,
tokens ni correos.

Claves: `notif:attempts:{stream}:{id}` (contador, 1 día).

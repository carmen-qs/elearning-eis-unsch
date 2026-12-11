-- Spec 015 (US6, FR-026, data-model.md §1.3): las clases demo apuntaban a UIDs de prueba de Cloudflare Stream que no
-- existen. Quedan «sin video» (se conservan título, orden y duración) y el asistente recibe `lesson.video.removed`
-- para borrar sus transcripciones de prueba. Idempotente: una segunda ejecución no encuentra filas.
WITH demo AS (
  SELECT id, course_id, stream_video_uid AS old
    FROM catalog.lessons
   WHERE stream_video_uid ~ '^demo[A-Za-z0-9]*x$'
     FOR UPDATE
), cleared AS (
  UPDATE catalog.lessons l SET stream_video_uid = NULL
    FROM demo
   WHERE l.id = demo.id
  RETURNING demo.id, demo.course_id, demo.old
)
INSERT INTO catalog.outbox (kind, payload)
SELECT 'event', jsonb_build_object(
         'type', 'lesson.video.removed',
         'occurredAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
         'requestId', 'demo-sin-video',
         'payload', jsonb_build_object('lessonId', id, 'courseId', course_id, 'videoId', old))
  FROM cleared;

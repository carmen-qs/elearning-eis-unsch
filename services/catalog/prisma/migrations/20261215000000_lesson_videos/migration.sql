-- Spec 015: video propio en S3 (MinIO en local). Ver specs/015-video-s3-cloudfront/data-model.md §1.2.
-- `lessons.stream_video_uid` guarda ahora el id (32 hex) del video vigente; con la opción Stream sigue siendo el UID.

CREATE TYPE "catalog"."LessonVideoStatus" AS ENUM ('uploading', 'processing', 'ready', 'rejected', 'cancelled', 'expired');

CREATE TABLE "catalog"."lesson_videos" (
  "id"                        CHAR(32)                       NOT NULL,
  "lesson_id"                 UUID                           NOT NULL,
  "course_id"                 UUID                           NOT NULL,
  "status"                    "catalog"."LessonVideoStatus"  NOT NULL DEFAULT 'uploading',
  "content_type"              VARCHAR(32)                    NOT NULL,
  "size_bytes"                BIGINT                         NOT NULL,
  "declared_duration_seconds" INTEGER                        NOT NULL,
  "duration_seconds"          NUMERIC(8,2),
  "multipart_upload_id"       VARCHAR(256),
  "part_size_bytes"           INTEGER,
  "rejection_reason"          VARCHAR(200),
  "lease_until"               TIMESTAMPTZ(6),
  "upload_expires_at"         TIMESTAMPTZ(6)                 NOT NULL,
  "created_by"                UUID                           NOT NULL,
  "created_at"                TIMESTAMPTZ(6)                 NOT NULL DEFAULT now(),
  "ready_at"                  TIMESTAMPTZ(6),
  CONSTRAINT "lesson_videos_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "lesson_videos_lesson_fkey" FOREIGN KEY ("lesson_id") REFERENCES "catalog"."lessons"("id") ON DELETE CASCADE,
  CONSTRAINT "lesson_videos_id_hex" CHECK ("id" ~ '^[a-f0-9]{32}$'),
  CONSTRAINT "lesson_videos_content_type" CHECK ("content_type" IN ('video/mp4', 'video/webm')),
  CONSTRAINT "lesson_videos_size" CHECK ("size_bytes" BETWEEN 1 AND 2147483648),
  CONSTRAINT "lesson_videos_declared_duration" CHECK ("declared_duration_seconds" BETWEEN 1 AND 3600),
  CONSTRAINT "lesson_videos_duration" CHECK ("duration_seconds" IS NULL OR "duration_seconds" BETWEEN 0 AND 3602),
  CONSTRAINT "lesson_videos_multipart" CHECK (
    ("size_bytes" > 104857600) = ("multipart_upload_id" IS NOT NULL AND "part_size_bytes" IS NOT NULL)),
  CONSTRAINT "lesson_videos_ready" CHECK (
    ("status" = 'ready') = ("ready_at" IS NOT NULL) AND ("status" <> 'ready' OR "duration_seconds" IS NOT NULL)),
  CONSTRAINT "lesson_videos_rejected" CHECK (("status" = 'rejected') = ("rejection_reason" IS NOT NULL))
);

CREATE INDEX "lesson_videos_lesson_status_idx" ON "catalog"."lesson_videos" ("lesson_id", "status");
CREATE INDEX "lesson_videos_status_lease_idx" ON "catalog"."lesson_videos" ("status", "lease_until");
CREATE INDEX "lesson_videos_status_expires_idx" ON "catalog"."lesson_videos" ("status", "upload_expires_at");
-- Una sola subida en curso o en proceso por clase (la nueva cancela la anterior en la misma transacción).
CREATE UNIQUE INDEX "lesson_videos_one_pending" ON "catalog"."lesson_videos" ("lesson_id")
  WHERE "status" IN ('uploading', 'processing');

-- Cola de objetos por borrar del almacenamiento (`videos/{id}/…`). La vacía el trabajo de limpieza; así ningún
-- archivo queda cobrando aunque la transacción que lo dejó huérfano no pudiera hablar con S3.
CREATE TABLE "catalog"."video_deletions" (
  "video_id"     CHAR(32)       NOT NULL,
  "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "attempts"     INTEGER        NOT NULL DEFAULT 0,
  CONSTRAINT "video_deletions_pkey" PRIMARY KEY ("video_id")
);

-- Toda fila de video que desaparece (reemplazo, clase o curso borrados) deja sus objetos en la cola.
CREATE FUNCTION "catalog"."queue_video_deletion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO catalog.video_deletions (video_id) VALUES (OLD.id) ON CONFLICT DO NOTHING;
  RETURN OLD;
END $$;
CREATE TRIGGER "lesson_videos_queue_deletion" AFTER DELETE ON "catalog"."lesson_videos"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."queue_video_deletion"();

-- Al borrar una clase con video (reemplazo del temario o curso borrado) se avisa al asistente para que borre la
-- transcripción y los subtítulos (evento `lesson.video.removed`, contracts/playback-captions-events.md).
CREATE FUNCTION "catalog"."lesson_video_removed_on_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.stream_video_uid IS NOT NULL THEN
    INSERT INTO catalog.outbox (kind, payload) VALUES ('event', jsonb_build_object(
      'type', 'lesson.video.removed',
      'occurredAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'requestId', 'lesson-deleted',
      'payload', jsonb_build_object('lessonId', OLD.id, 'courseId', OLD.course_id, 'videoId', OLD.stream_video_uid)));
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER "lessons_video_removed" AFTER DELETE ON "catalog"."lessons"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."lesson_video_removed_on_delete"();

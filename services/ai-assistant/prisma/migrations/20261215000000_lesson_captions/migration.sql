-- Spec 015: subtítulos automáticos (Whisper) por clase. Ver specs/015-video-s3-cloudfront/data-model.md §3.1.
CREATE TYPE "ai"."CaptionsStatus" AS ENUM ('pending', 'running', 'ready', 'failed');

CREATE TABLE "ai"."lesson_captions" (
  "lesson_id"        UUID                  NOT NULL,
  "course_id"        UUID                  NOT NULL,
  "video_id"         CHAR(32)              NOT NULL,
  "status"           "ai"."CaptionsStatus" NOT NULL DEFAULT 'pending',
  "attempts"         INTEGER               NOT NULL DEFAULT 0,
  "next_attempt_at"  TIMESTAMPTZ(6)        NOT NULL DEFAULT now(),
  "lease_until"      TIMESTAMPTZ(6),
  "duration_seconds" NUMERIC(8,2)          NOT NULL,
  "last_error"       VARCHAR(200),
  "updated_at"       TIMESTAMPTZ(6)        NOT NULL DEFAULT now(),
  CONSTRAINT "lesson_captions_pkey" PRIMARY KEY ("lesson_id"),
  CONSTRAINT "lesson_captions_attempts" CHECK ("attempts" BETWEEN 0 AND 6),
  CONSTRAINT "lesson_captions_video_hex" CHECK ("video_id" ~ '^[a-f0-9]{32}$'),
  CONSTRAINT "lesson_captions_duration" CHECK ("duration_seconds" > 0)
);

CREATE INDEX "lesson_captions_due_idx" ON "ai"."lesson_captions" ("status", "next_attempt_at");

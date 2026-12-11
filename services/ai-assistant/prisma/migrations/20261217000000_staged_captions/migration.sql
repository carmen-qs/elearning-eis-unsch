-- Spec 017 (R-08): subtítulos de videos del borrador de un curso vivo, por video. No tocan la fila vigente de la
-- clase (`lesson_captions`) ni el RAG; al aprobarse, `lesson.video.ready` reutiliza el VTT ya generado.
CREATE TABLE "ai"."staged_captions" (
  "video_id"         CHAR(32)              NOT NULL,
  "lesson_id"        UUID                  NOT NULL,
  "course_id"        UUID                  NOT NULL,
  "status"           "ai"."CaptionsStatus" NOT NULL DEFAULT 'pending',
  "attempts"         INTEGER               NOT NULL DEFAULT 0,
  "next_attempt_at"  TIMESTAMPTZ(6)        NOT NULL DEFAULT now(),
  "lease_until"      TIMESTAMPTZ(6),
  "duration_seconds" NUMERIC(8,2)          NOT NULL,
  "last_error"       VARCHAR(200),
  "updated_at"       TIMESTAMPTZ(6)        NOT NULL DEFAULT now(),
  CONSTRAINT "staged_captions_pkey" PRIMARY KEY ("video_id"),
  CONSTRAINT "staged_captions_attempts" CHECK ("attempts" BETWEEN 0 AND 6),
  CONSTRAINT "staged_captions_video_hex" CHECK ("video_id" ~ '^[a-f0-9]{32}$'),
  CONSTRAINT "staged_captions_duration" CHECK ("duration_seconds" > 0)
);

CREATE INDEX "staged_captions_due_idx" ON "ai"."staged_captions" ("status", "next_attempt_at");

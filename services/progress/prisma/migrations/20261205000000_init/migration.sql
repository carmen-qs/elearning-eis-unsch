CREATE SCHEMA IF NOT EXISTS "progress";

CREATE TABLE "progress"."enrollments" (
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("user_id", "course_id")
);

CREATE TABLE "progress"."lesson_progress" (
    "user_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "position_s" INTEGER NOT NULL,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "lesson_progress_pkey" PRIMARY KEY ("user_id", "lesson_id"),
    CONSTRAINT "lesson_progress_position_nonneg" CHECK ("position_s" >= 0)
);
CREATE INDEX "lesson_progress_user_id_course_id_idx" ON "progress"."lesson_progress"("user_id", "course_id");

CREATE TABLE "progress"."course_completions" (
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "completed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "course_completions_pkey" PRIMARY KEY ("user_id", "course_id")
);

CREATE TABLE "progress"."outbox" (
    "id" BIGSERIAL NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "processed_at" TIMESTAMPTZ(6),
    "last_error" TEXT,
    CONSTRAINT "outbox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "outbox_kind_valid" CHECK ("kind" IN ('event'))
);
CREATE INDEX "outbox_pending_idx" ON "progress"."outbox" ("available_at") WHERE "processed_at" IS NULL;

-- ADR-018: registro de cada volcado de posición, particionado por mes (borrar un mes es soltar una partición).
CREATE TABLE "progress"."progress_events" (
    "id" BIGSERIAL,
    "user_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "position_s" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("id", "created_at")
) PARTITION BY RANGE ("created_at");
CREATE INDEX "progress_events_user_created_idx" ON "progress"."progress_events" ("user_id", "created_at");
-- Red de seguridad: un instante sin partición no hace fallar el volcado.
CREATE TABLE "progress"."progress_events_default" PARTITION OF "progress"."progress_events" DEFAULT;

-- Crea las particiones de este mes y de los `months` siguientes (idempotente).
CREATE FUNCTION "progress"."ensure_event_partitions"(months integer) RETURNS integer AS $$
DECLARE
  start_month date;
  from_ts timestamptz;
  to_ts timestamptz;
  part text;
  created integer := 0;
BEGIN
  FOR i IN 0..months LOOP
    start_month := (date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => i))::date;
    from_ts := start_month::timestamptz;
    to_ts := (start_month + interval '1 month')::timestamptz;
    part := 'progress_events_' || to_char(start_month, 'YYYY_MM');
    IF to_regclass(format('progress.%I', part)) IS NULL THEN
      EXECUTE format('CREATE TABLE progress.%I PARTITION OF progress.progress_events FOR VALUES FROM (%L) TO (%L)', part, from_ts, to_ts);
      created := created + 1;
    END IF;
  END LOOP;
  RETURN created;
END;
$$ LANGUAGE plpgsql;

SELECT "progress"."ensure_event_partitions"(3);

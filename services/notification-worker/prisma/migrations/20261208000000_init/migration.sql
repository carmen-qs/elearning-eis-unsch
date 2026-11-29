CREATE SCHEMA IF NOT EXISTS "notification";

CREATE TABLE "notification"."sent" (
    "dedupe_key" VARCHAR(200) NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "user_id" UUID,
    "status" VARCHAR(10) NOT NULL,
    "claimed_at" TIMESTAMPTZ(6) NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    CONSTRAINT "sent_pkey" PRIMARY KEY ("dedupe_key"),
    CONSTRAINT "sent_status_valid" CHECK ("status" IN ('SENDING', 'SENT', 'SKIPPED'))
);

CREATE TABLE "notification"."expirations" (
    "enrollment_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "course_slug" VARCHAR(200) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "notified_at" TIMESTAMPTZ(6),
    CONSTRAINT "expirations_pkey" PRIMARY KEY ("enrollment_id")
);
CREATE INDEX "expirations_pending_idx" ON "notification"."expirations" ("expires_at") WHERE "notified_at" IS NULL;

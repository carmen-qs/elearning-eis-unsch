CREATE SCHEMA IF NOT EXISTS "certificate";

CREATE TABLE "certificate"."certificates" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "user_name" VARCHAR(120) NOT NULL,
    "course_title" VARCHAR(200) NOT NULL,
    "teacher_name" VARCHAR(120) NOT NULL,
    "completed_at" TIMESTAMPTZ(6) NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "content_hash" CHAR(64) NOT NULL,
    CONSTRAINT "certificates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "certificates_code_key" ON "certificate"."certificates"("code");
-- Nunca dos certificados para el mismo estudiante y curso (RF-18).
CREATE UNIQUE INDEX "certificates_user_course_key" ON "certificate"."certificates"("user_id", "course_id");
CREATE INDEX "certificates_user_id_issued_at_idx" ON "certificate"."certificates"("user_id", "issued_at" DESC);

CREATE TABLE "certificate"."certificate_pdfs" (
    "code" VARCHAR(20) NOT NULL,
    "data" BYTEA NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "certificate_pdfs_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "certificate"."outbox" (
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
CREATE INDEX "outbox_pending_idx" ON "certificate"."outbox" ("available_at") WHERE "processed_at" IS NULL;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "auth";

-- CreateEnum
CREATE TYPE "auth"."Role" AS ENUM ('student', 'teacher', 'director');

-- CreateEnum
CREATE TYPE "auth"."EmailTokenType" AS ENUM ('verify_email', 'reset_password');

-- CreateEnum
CREATE TYPE "auth"."SessionEndReason" AS ENUM ('logout', 'limit_exceeded', 'password_reset', 'expired', 'token_reuse');

-- CreateTable
CREATE TABLE "auth"."users" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "auth"."Role" NOT NULL DEFAULT 'student',
    "email_verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."email_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "auth"."EmailTokenType" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "device" VARCHAR(255) NOT NULL,
    "ip" INET NOT NULL,
    "country" VARCHAR(2),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),
    "end_reason" "auth"."SessionEndReason",
    "suspicious" BOOLEAN NOT NULL DEFAULT false,
    "suspicious_at" TIMESTAMPTZ(6),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."role_changes" (
    "id" UUID NOT NULL,
    "target_user_id" UUID NOT NULL,
    "changed_by" UUID NOT NULL,
    "from_role" "auth"."Role" NOT NULL,
    "to_role" "auth"."Role" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."security_events" (
    "id" UUID NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "user_id" UUID,
    "ip" INET NOT NULL,
    "request_id" VARCHAR(64) NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "auth"."users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "email_tokens_token_hash_key" ON "auth"."email_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "email_tokens_user_id_idx" ON "auth"."email_tokens"("user_id");

-- CreateIndex
CREATE INDEX "sessions_user_id_created_at_idx" ON "auth"."sessions"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "role_changes_target_user_id_created_at_idx" ON "auth"."role_changes"("target_user_id", "created_at");

-- CreateIndex
CREATE INDEX "security_events_user_id_created_at_idx" ON "auth"."security_events"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "security_events_type_created_at_idx" ON "auth"."security_events"("type", "created_at");

-- AddForeignKey
ALTER TABLE "auth"."email_tokens" ADD CONSTRAINT "email_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Restricciones de data-model.md que Prisma no expresa
ALTER TABLE "auth"."users" ADD CONSTRAINT "users_email_normalized_chk" CHECK ("email" = lower(btrim("email")));
ALTER TABLE "auth"."users" ADD CONSTRAINT "users_name_not_empty_chk" CHECK (char_length(btrim("name")) > 0);
ALTER TABLE "auth"."role_changes" ADD CONSTRAINT "role_changes_distinct_roles_chk" CHECK ("from_role" <> "to_role");

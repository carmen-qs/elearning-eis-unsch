-- Spec 017 (data-model.md §1): postulaciones e invitaciones de docentes, origen del cambio de rol y
-- auditoría de solo anexar.

CREATE TYPE "auth"."TeacherApplicationStatus" AS ENUM ('pending', 'approved', 'rejected', 'approved_by_invitation');
CREATE TYPE "auth"."TeacherInvitationStatus" AS ENUM ('pending', 'accepted', 'revoked', 'expired');
CREATE TYPE "auth"."RoleChangeSource" AS ENUM ('manual', 'application', 'invitation', 'removal');

CREATE TABLE "auth"."teacher_applications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "specialty" VARCHAR(120) NOT NULL,
    "bio" VARCHAR(2000) NOT NULL,
    "profile_url" VARCHAR(300) NOT NULL,
    "proposed_title" VARCHAR(120) NOT NULL,
    "proposed_summary" VARCHAR(1000) NOT NULL,
    "status" "auth"."TeacherApplicationStatus" NOT NULL DEFAULT 'pending',
    "rejection_reason" VARCHAR(500),
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "teacher_applications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "teacher_applications_user_id_fkey" FOREIGN KEY ("user_id")
        REFERENCES "auth"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "teacher_applications_profile_url_https" CHECK ("profile_url" LIKE 'https://%'),
    CONSTRAINT "teacher_applications_reason_iff_rejected" CHECK (
        ("status" = 'rejected') = ("rejection_reason" IS NOT NULL)
    ),
    CONSTRAINT "teacher_applications_decided_iff_not_pending" CHECK (
        ("status" = 'pending') = ("decided_at" IS NULL)
    )
);
-- Como máximo una solicitud pendiente por cuenta (FR-003).
CREATE UNIQUE INDEX "teacher_applications_one_pending" ON "auth"."teacher_applications"("user_id")
    WHERE "status" = 'pending';
CREATE INDEX "teacher_applications_status_created_at_idx" ON "auth"."teacher_applications"("status", "created_at");
CREATE INDEX "teacher_applications_user_id_created_at_idx" ON "auth"."teacher_applications"("user_id", "created_at");

CREATE TABLE "auth"."teacher_invitations" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "status" "auth"."TeacherInvitationStatus" NOT NULL DEFAULT 'pending',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "invited_by" UUID NOT NULL,
    "resend_count" INTEGER NOT NULL DEFAULT 0,
    "last_sent_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_user_id" UUID,
    "accepted_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "teacher_invitations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "teacher_invitations_resend_count_check" CHECK ("resend_count" >= 0)
);
CREATE UNIQUE INDEX "teacher_invitations_token_hash_key" ON "auth"."teacher_invitations"("token_hash");
-- Sin invitaciones pendientes duplicadas para un mismo correo (FR-012).
CREATE UNIQUE INDEX "teacher_invitations_one_pending" ON "auth"."teacher_invitations"("email")
    WHERE "status" = 'pending';
CREATE INDEX "teacher_invitations_status_created_at_idx" ON "auth"."teacher_invitations"("status", "created_at");

ALTER TABLE "auth"."role_changes" ADD COLUMN "source" "auth"."RoleChangeSource" NOT NULL DEFAULT 'manual';

-- FR-024: los eventos de seguridad y auditoría son de solo anexar para el usuario de la aplicación.
REVOKE UPDATE, DELETE ON "auth"."security_events" FROM CURRENT_USER;

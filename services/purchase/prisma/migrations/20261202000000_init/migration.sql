-- Esquema purchase (data-model.md). Los CHECK e índices parciales están a mano.
CREATE SCHEMA IF NOT EXISTS "purchase";

CREATE TYPE "purchase"."PaymentStatus" AS ENUM ('PENDING', 'PAID', 'REJECTED', 'EXPIRED');
CREATE TYPE "purchase"."EnrollmentType" AS ENUM ('PAID', 'FREE');

CREATE TABLE "purchase"."coupons" (
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "discount_pct" SMALLINT NOT NULL,
    "valid_from" TIMESTAMPTZ(6) NOT NULL,
    "valid_until" TIMESTAMPTZ(6) NOT NULL,
    "max_uses" INTEGER NOT NULL,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deactivated_at" TIMESTAMPTZ(6),
    "deactivated_by" UUID,
    CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase"."payments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "course_slug" VARCHAR(200) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'PEN',
    "original_amount_cents" INTEGER NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "coupon_id" UUID,
    "gateway" VARCHAR(20) NOT NULL,
    "gateway_charge_id" VARCHAR(100),
    "status" "purchase"."PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "reject_reason" VARCHAR(300),
    "idempotency_key" VARCHAR(100) NOT NULL,
    "request_fingerprint" VARCHAR(64) NOT NULL,
    "coupon_released" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase"."enrollments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "course_slug" VARCHAR(200) NOT NULL,
    "type" "purchase"."EnrollmentType" NOT NULL,
    "payment_id" UUID,
    "expires_at" TIMESTAMPTZ(6),
    "expired_notified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase"."outbox" (
    "id" BIGSERIAL NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "processed_at" TIMESTAMPTZ(6),
    "last_error" TEXT,
    CONSTRAINT "outbox_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase"."audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "actor_id" UUID NOT NULL,
    "action" VARCHAR(60) NOT NULL,
    "entity" VARCHAR(60) NOT NULL,
    "entity_id" VARCHAR(100) NOT NULL,
    "data" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "coupons_code_key" ON "purchase"."coupons"("code");
CREATE UNIQUE INDEX "payments_user_idempotency_key" ON "purchase"."payments"("user_id", "idempotency_key");
CREATE UNIQUE INDEX "enrollments_user_course_key" ON "purchase"."enrollments"("user_id", "course_id");
CREATE INDEX "audit_logs_entity_entity_id_idx" ON "purchase"."audit_logs"("entity", "entity_id");

ALTER TABLE "purchase"."payments" ADD CONSTRAINT "payments_coupon_id_fkey"
  FOREIGN KEY ("coupon_id") REFERENCES "purchase"."coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Reglas que Prisma no modela
ALTER TABLE "purchase"."coupons"
  ADD CONSTRAINT "coupons_code_upper" CHECK ("code" = upper("code")),
  ADD CONSTRAINT "coupons_pct_range" CHECK ("discount_pct" BETWEEN 1 AND 100),
  ADD CONSTRAINT "coupons_dates" CHECK ("valid_until" > "valid_from"),
  ADD CONSTRAINT "coupons_max_uses_pos" CHECK ("max_uses" > 0),
  ADD CONSTRAINT "coupons_used_range" CHECK ("used_count" >= 0 AND "used_count" <= "max_uses");

ALTER TABLE "purchase"."payments"
  ADD CONSTRAINT "payments_amounts" CHECK ("original_amount_cents" >= 0 AND "amount_cents" >= 0 AND "amount_cents" <= "original_amount_cents");
-- Un solo pago pendiente por (usuario, curso): impide cobros dobles con claves distintas (DA-008).
CREATE UNIQUE INDEX "payments_one_pending_per_user_course" ON "purchase"."payments"("user_id", "course_id") WHERE "status" = 'PENDING';
CREATE INDEX "payments_user_history_idx" ON "purchase"."payments"("user_id", "created_at" DESC, "id" DESC);
CREATE INDEX "payments_pending_idx" ON "purchase"."payments"("created_at") WHERE "status" = 'PENDING';

ALTER TABLE "purchase"."enrollments"
  ADD CONSTRAINT "enrollments_expiry_by_type" CHECK (
    ("type" = 'FREE' AND "expires_at" IS NOT NULL) OR ("type" = 'PAID' AND "expires_at" IS NULL));
CREATE INDEX "enrollments_free_expiry_idx" ON "purchase"."enrollments"("expires_at")
  WHERE "type" = 'FREE' AND "expired_notified_at" IS NULL;

ALTER TABLE "purchase"."outbox" ADD CONSTRAINT "outbox_kind_valid" CHECK ("kind" IN ('event'));
CREATE INDEX "outbox_pending_idx" ON "purchase"."outbox" ("available_at") WHERE "processed_at" IS NULL;

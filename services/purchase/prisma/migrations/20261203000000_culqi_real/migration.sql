-- Pago real con Culqi (spec 011): token de un solo uso, 3DS y deduplicación de avisos.
ALTER TABLE "purchase"."payments"
  ADD COLUMN "token_hash" VARCHAR(64),
  ADD COLUMN "three_ds_required" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "payments_token_hash_key" ON "purchase"."payments"("token_hash");

CREATE TABLE "purchase"."processed_gateway_events" (
    "event_id" VARCHAR(100) NOT NULL,
    "payment_id" UUID,
    "outcome" VARCHAR(20) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_gateway_events_pkey" PRIMARY KEY ("event_id")
);

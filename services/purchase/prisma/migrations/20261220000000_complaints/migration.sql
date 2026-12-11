-- Libro de Reclamaciones virtual (spec 018): hojas de solo anexar con correlativo anual sin huecos.
CREATE TABLE "purchase"."complaint_counters" (
    "year" INTEGER NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "complaint_counters_pkey" PRIMARY KEY ("year")
);

CREATE TABLE "purchase"."complaints" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "year" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "consumer_name" VARCHAR(120) NOT NULL,
    "doc_type" VARCHAR(10) NOT NULL,
    "doc_number" VARCHAR(12) NOT NULL,
    "address" VARCHAR(200) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "is_minor" BOOLEAN NOT NULL,
    "guardian_name" VARCHAR(120),
    "guardian_doc" VARCHAR(12),
    "good_kind" VARCHAR(10) NOT NULL,
    "amount_cents" INTEGER,
    "description" VARCHAR(200) NOT NULL,
    "detail" VARCHAR(3000) NOT NULL,
    "request" VARCHAR(1000) NOT NULL,
    "user_id" UUID,
    "filed_at" TIMESTAMPTZ(6) NOT NULL,
    "response_due_on" DATE NOT NULL,

    CONSTRAINT "complaints_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "complaints_kind_check" CHECK ("kind" IN ('reclamo', 'queja')),
    CONSTRAINT "complaints_good_kind_check" CHECK ("good_kind" IN ('product', 'service'))
);

CREATE UNIQUE INDEX "complaints_number_key" ON "purchase"."complaints"("number");
CREATE UNIQUE INDEX "complaints_year_seq_key" ON "purchase"."complaints"("year", "seq");

-- Registro de solo anexar: ni la aplicación (que puede conectarse como superusuario) cambia ni borra una hoja.
CREATE FUNCTION "purchase"."complaints_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'purchase.complaints es de solo anexar';
END;
$$;

CREATE TRIGGER "complaints_append_only"
  BEFORE UPDATE OR DELETE ON "purchase"."complaints"
  FOR EACH ROW EXECUTE FUNCTION "purchase"."complaints_append_only"();

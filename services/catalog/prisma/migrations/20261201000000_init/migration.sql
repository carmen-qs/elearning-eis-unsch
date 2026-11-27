-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "catalog";

-- CreateEnum
CREATE TYPE "catalog"."CourseStatus" AS ENUM ('draft', 'in_review', 'published', 'rejected');

-- CreateEnum
CREATE TYPE "catalog"."Modality" AS ENUM ('paid', 'free_limited');

-- CreateEnum
CREATE TYPE "catalog"."SubmissionKind" AS ENUM ('initial', 'change');

-- CreateEnum
CREATE TYPE "catalog"."SubmissionStatus" AS ENUM ('pending', 'approved', 'rejected', 'withdrawn');

-- CreateTable
CREATE TABLE "catalog"."categories" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(300) NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."courses" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(120) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category_id" UUID NOT NULL,
    "teacher_id" UUID NOT NULL,
    "teacher_name" VARCHAR(120) NOT NULL,
    "status" "catalog"."CourseStatus" NOT NULL DEFAULT 'draft',
    "modality" "catalog"."Modality" NOT NULL DEFAULT 'paid',
    "price_cents" INTEGER,
    "access_start" TIMESTAMPTZ(6),
    "access_end" TIMESTAMPTZ(6),
    "min_progress_pct" SMALLINT,
    "duration_seconds" INTEGER NOT NULL DEFAULT 0,
    "lesson_count" INTEGER NOT NULL DEFAULT 0,
    "rating_sum" INTEGER NOT NULL DEFAULT 0,
    "rating_count" INTEGER NOT NULL DEFAULT 0,
    -- GENERADA: nunca se escribe (data-model.md `courses.rating_avg`)
    "rating_avg" DECIMAL(4,3) GENERATED ALWAYS AS (
        CASE WHEN "rating_count" > 0 THEN round("rating_sum"::numeric / "rating_count", 3) END
    ) STORED,
    "search_vector" tsvector,
    "version" INTEGER NOT NULL DEFAULT 1,
    "rejection_reason" VARCHAR(1000),
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."sections" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."lessons" (
    "id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "duration_seconds" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "lessons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."submissions" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "kind" "catalog"."SubmissionKind" NOT NULL,
    "status" "catalog"."SubmissionStatus" NOT NULL,
    "proposed" JSONB,
    "submitted_by" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "reason" VARCHAR(1000),

    CONSTRAINT "submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."reviews" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "author_name" VARCHAR(120) NOT NULL,
    "rating" SMALLINT NOT NULL,
    "comment" VARCHAR(2000) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edited_at" TIMESTAMPTZ(6),
    "hidden_at" TIMESTAMPTZ(6),
    "hidden_by" UUID,
    "hidden_reason" VARCHAR(500),

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."audit_log" (
    "id" BIGSERIAL NOT NULL,
    "course_id" UUID,
    "actor_id" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "request_id" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."outbox" (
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

-- CreateIndex
CREATE UNIQUE INDEX "categories_slug_key" ON "catalog"."categories"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "categories_name_key" ON "catalog"."categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "courses_slug_key" ON "catalog"."courses"("slug");

-- CreateIndex
CREATE INDEX "courses_teacher_id_updated_at_id_idx" ON "catalog"."courses"("teacher_id", "updated_at" DESC, "id");

-- CreateIndex
CREATE INDEX "courses_status_updated_at_idx" ON "catalog"."courses"("status", "updated_at");

-- CreateIndex
ALTER TABLE "catalog"."sections" ADD CONSTRAINT "sections_course_id_position_key" UNIQUE ("course_id", "position") DEFERRABLE INITIALLY DEFERRED;

-- CreateIndex
CREATE INDEX "lessons_course_id_idx" ON "catalog"."lessons"("course_id");

-- CreateIndex
ALTER TABLE "catalog"."lessons" ADD CONSTRAINT "lessons_section_id_position_key" UNIQUE ("section_id", "position") DEFERRABLE INITIALLY DEFERRED;

-- CreateIndex
CREATE INDEX "submissions_status_submitted_at_id_idx" ON "catalog"."submissions"("status", "submitted_at", "id");

-- CreateIndex
CREATE INDEX "submissions_course_id_submitted_at_idx" ON "catalog"."submissions"("course_id", "submitted_at");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_course_id_student_id_key" ON "catalog"."reviews"("course_id", "student_id");

-- CreateIndex
CREATE INDEX "audit_log_course_id_created_at_idx" ON "catalog"."audit_log"("course_id", "created_at");

-- AddForeignKey
ALTER TABLE "catalog"."courses" ADD CONSTRAINT "courses_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "catalog"."categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."sections" ADD CONSTRAINT "sections_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "catalog"."courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."lessons" ADD CONSTRAINT "lessons_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "catalog"."sections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."lessons" ADD CONSTRAINT "lessons_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "catalog"."courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."submissions" ADD CONSTRAINT "submissions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "catalog"."courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."reviews" ADD CONSTRAINT "reviews_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "catalog"."courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================================
-- A partir de aquí: objetos que Prisma no modela (research R-04, R-11, R-13; data-model.md)
-- ============================================================================

-- Búsqueda en español sin distinguir mayúsculas ni tildes. `unaccent` es una extensión "de
-- confianza" en PostgreSQL 16: el dueño de la base puede crearla.
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE TEXT SEARCH CONFIGURATION "catalog"."es_unaccent" (COPY = pg_catalog.spanish);
ALTER TEXT SEARCH CONFIGURATION "catalog"."es_unaccent"
    ALTER MAPPING FOR hword, hword_part, word WITH unaccent, spanish_stem;

-- `search_vector`: título (A), categoría y docente (B), descripción (C).
CREATE FUNCTION "catalog"."courses_search_vector_update"() RETURNS trigger AS $$
BEGIN
    NEW."search_vector" :=
        setweight(to_tsvector('catalog.es_unaccent', coalesce(NEW."title", '')), 'A') ||
        setweight(to_tsvector('catalog.es_unaccent',
            coalesce((SELECT c."name" FROM "catalog"."categories" c WHERE c."id" = NEW."category_id"), '')
            || ' ' || coalesce(NEW."teacher_name", '')), 'B') ||
        setweight(to_tsvector('catalog.es_unaccent', coalesce(NEW."description", '')), 'C');
    RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "courses_search_vector_trg"
    BEFORE INSERT OR UPDATE OF "title", "description", "category_id", "teacher_name"
    ON "catalog"."courses"
    FOR EACH ROW EXECUTE FUNCTION "catalog"."courses_search_vector_update"();

-- Renombrar una categoría "toca" sus cursos para recalcular su vector.
CREATE FUNCTION "catalog"."categories_touch_courses"() RETURNS trigger AS $$
BEGIN
    UPDATE "catalog"."courses" SET "category_id" = "category_id" WHERE "category_id" = NEW."id";
    RETURN NULL;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "categories_touch_courses_trg"
    AFTER UPDATE OF "name" ON "catalog"."categories"
    FOR EACH ROW WHEN (OLD."name" IS DISTINCT FROM NEW."name")
    EXECUTE FUNCTION "catalog"."categories_touch_courses"();

-- Índices de lectura pública: solo cursos publicados.
CREATE INDEX "courses_pub_search_gin" ON "catalog"."courses" USING GIN ("search_vector") WHERE "status" = 'published';
CREATE INDEX "courses_pub_category_idx" ON "catalog"."courses" ("category_id", "published_at" DESC, "id") WHERE "status" = 'published';
CREATE INDEX "courses_pub_modality_price_idx" ON "catalog"."courses" ("modality", "price_cents", "id") WHERE "status" = 'published';
CREATE INDEX "courses_pub_rating_idx" ON "catalog"."courses" ("rating_avg" DESC NULLS LAST, "rating_count" DESC, "id") WHERE "status" = 'published';
CREATE INDEX "courses_pub_newest_idx" ON "catalog"."courses" ("published_at" DESC, "id") WHERE "status" = 'published';

-- Coherencia de datos del curso (FR-011). Un borrador puede estar incompleto (FR-014 lo valida al enviar).
ALTER TABLE "catalog"."courses"
    ADD CONSTRAINT "courses_price_positive" CHECK ("price_cents" IS NULL OR "price_cents" > 0),
    ADD CONSTRAINT "courses_progress_range" CHECK ("min_progress_pct" IS NULL OR "min_progress_pct" BETWEEN 1 AND 100),
    ADD CONSTRAINT "courses_counters_nonneg" CHECK ("rating_sum" >= 0 AND "rating_count" >= 0 AND "duration_seconds" >= 0 AND "lesson_count" >= 0),
    ADD CONSTRAINT "courses_version_positive" CHECK ("version" >= 1),
    ADD CONSTRAINT "courses_modality_consistency" CHECK (
        "status" = 'draft' OR (
            CASE "modality"
                WHEN 'paid' THEN "price_cents" IS NOT NULL AND "price_cents" > 0
                    AND "access_start" IS NULL AND "access_end" IS NULL AND "min_progress_pct" IS NULL
                WHEN 'free_limited' THEN "price_cents" IS NULL
                    AND "access_start" IS NOT NULL AND "access_end" IS NOT NULL
                    AND "access_start" < "access_end" AND "min_progress_pct" IS NOT NULL
            END
        )
    );

ALTER TABLE "catalog"."sections" ADD CONSTRAINT "sections_position_positive" CHECK ("position" >= 1);
ALTER TABLE "catalog"."lessons"
    ADD CONSTRAINT "lessons_position_positive" CHECK ("position" >= 1),
    ADD CONSTRAINT "lessons_duration_positive" CHECK ("duration_seconds" > 0);

-- Revisiones: una sola pendiente por curso, motivo obligatorio en un rechazo, `proposed` solo en cambios.
CREATE UNIQUE INDEX "submissions_one_pending_per_course" ON "catalog"."submissions" ("course_id") WHERE "status" = 'pending';
ALTER TABLE "catalog"."submissions"
    ADD CONSTRAINT "submissions_reject_needs_reason" CHECK ("status" <> 'rejected' OR ("reason" IS NOT NULL AND length(btrim("reason")) > 0)),
    ADD CONSTRAINT "submissions_proposed_only_change" CHECK ("kind" = 'change' OR "proposed" IS NULL);

-- Reseñas (FR-022, FR-025, FR-032).
ALTER TABLE "catalog"."reviews"
    ADD CONSTRAINT "reviews_rating_range" CHECK ("rating" BETWEEN 1 AND 5),
    ADD CONSTRAINT "reviews_comment_not_blank" CHECK (length(btrim("comment")) > 0),
    ADD CONSTRAINT "reviews_hidden_needs_reason" CHECK ("hidden_at" IS NULL OR ("hidden_reason" IS NOT NULL AND length(btrim("hidden_reason")) > 0));
CREATE INDEX "reviews_visible_by_course_idx" ON "catalog"."reviews" ("course_id", "created_at" DESC, "id") WHERE "hidden_at" IS NULL;

-- Outbox (ADR-016): filas pendientes.
ALTER TABLE "catalog"."outbox" ADD CONSTRAINT "outbox_kind_valid" CHECK ("kind" IN ('cache', 'event'));
CREATE INDEX "outbox_pending_idx" ON "catalog"."outbox" ("available_at") WHERE "processed_at" IS NULL;

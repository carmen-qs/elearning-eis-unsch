-- Spec 017 (data-model.md §2): «Próximamente», versión en borrador de cursos vivos, videos `staged`
-- y auditoría de solo anexar.

ALTER TYPE "catalog"."CourseStatus" ADD VALUE IF NOT EXISTS 'coming_soon';

CREATE TYPE "catalog"."CourseDraftStatus" AS ENUM ('editing', 'in_review');

CREATE TABLE "catalog"."course_drafts" (
    "course_id" UUID NOT NULL,
    "content" JSONB NOT NULL,
    "status" "catalog"."CourseDraftStatus" NOT NULL DEFAULT 'editing',
    "base_version" INTEGER NOT NULL,
    "last_rejection_reason" VARCHAR(500),
    "created_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "course_drafts_pkey" PRIMARY KEY ("course_id"),
    CONSTRAINT "course_drafts_course_id_fkey" FOREIGN KEY ("course_id")
        REFERENCES "catalog"."courses"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Un video puede pertenecer a una clase que todavía solo existe en el borrador (R-08): sin FK.
-- El borrado en cascada al quitar una clase viva se conserva con un trigger.
ALTER TABLE "catalog"."lesson_videos" DROP CONSTRAINT "lesson_videos_lesson_fkey";
ALTER TABLE "catalog"."lesson_videos" ADD COLUMN "staged" BOOLEAN NOT NULL DEFAULT false;

CREATE FUNCTION "catalog"."delete_lesson_videos"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "catalog"."lesson_videos" WHERE "lesson_id" = OLD."id" AND "staged" = false;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "lessons_delete_videos" AFTER DELETE ON "catalog"."lessons"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."delete_lesson_videos"();

-- FR-024: el historial de cambios es de solo anexar para el usuario de la aplicación.
REVOKE UPDATE, DELETE ON "catalog"."audit_log" FROM CURRENT_USER;

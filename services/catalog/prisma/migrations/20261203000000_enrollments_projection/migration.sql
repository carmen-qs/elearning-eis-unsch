-- Proyección de las inscripciones del módulo de compra (evento purchase:events). Una fila por
-- (usuario, curso); `expires_at` nulo = acceso sin vencimiento.
CREATE TABLE "catalog"."enrollments" (
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("user_id", "course_id")
);
CREATE INDEX "enrollments_course_id_idx" ON "catalog"."enrollments"("course_id");

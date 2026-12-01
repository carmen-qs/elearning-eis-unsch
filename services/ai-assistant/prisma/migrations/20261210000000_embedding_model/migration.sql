-- Spec 012: modelo de embeddings de cada clase. NULL en filas anteriores: se considera «otro modelo»
-- y fuerza la re-ingesta la próxima vez que se ingeste la clase.
ALTER TABLE "ai"."lesson_transcripts" ADD COLUMN "embedding_model" VARCHAR(100);

CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA IF NOT EXISTS "ai";

CREATE TABLE "ai"."lesson_transcripts" (
    "lesson_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "source_hash" CHAR(64) NOT NULL,
    "chunk_count" INTEGER NOT NULL,
    "ingested_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "lesson_transcripts_pkey" PRIMARY KEY ("lesson_id")
);

-- Fragmentos de ~60 s con su embedding (multilingual-e5-small, 384 dimensiones).
CREATE TABLE "ai"."transcript_chunks" (
    "id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "start_s" INTEGER NOT NULL,
    "end_s" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "embedding" vector(384) NOT NULL,
    CONSTRAINT "transcript_chunks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "transcript_chunks_span" CHECK ("end_s" >= "start_s")
);
CREATE UNIQUE INDEX "transcript_chunks_lesson_position_key" ON "ai"."transcript_chunks"("lesson_id", "position");
-- Búsqueda aproximada por coseno (HNSW). El filtro por lesson_id se aplica además en la consulta.
CREATE INDEX "transcript_chunks_embedding_hnsw" ON "ai"."transcript_chunks" USING hnsw ("embedding" vector_cosine_ops);

CREATE TABLE "ai"."chat_messages" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "chunk_ids" UUID[],
    "cached" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "chat_messages_lesson_id_created_at_idx" ON "ai"."chat_messages"("lesson_id", "created_at");
CREATE INDEX "chat_messages_user_id_created_at_idx" ON "ai"."chat_messages"("user_id", "created_at");

CREATE TABLE "ai"."enrollments" (
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("user_id", "course_id")
);

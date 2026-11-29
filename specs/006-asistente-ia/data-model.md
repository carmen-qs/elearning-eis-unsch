# Data Model: esquema `ai`

- **lesson_transcripts**: `lesson_id` PK, `course_id`, `source_hash` char(64), `chunk_count`, `ingested_at`.
- **transcript_chunks**: `id` uuid PK, `lesson_id`, `course_id`, `position`, `start_s`, `end_s`, `text`, `embedding vector(384)`; índice HNSW `vector_cosine_ops`; índice (lesson_id, position).
- **chat_messages**: `id` uuid PK, `user_id`, `lesson_id`, `course_id`, `question`, `answer`, `chunk_ids` uuid[], `cached` bool, `created_at`; índice (lesson_id, created_at), (user_id, created_at).
- **enrollments**: proyección (user_id, course_id, expires_at); PK (user_id, course_id).

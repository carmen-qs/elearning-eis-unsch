# Data Model: esquema `certificate`

- **certificates**: `id` uuid PK, `code` varchar(20) único, `user_id`, `course_id`, `user_name`, `course_title`, `teacher_name`, `completed_at`, `issued_at`, `content_hash` char(64), `pdf_path` text; único (user_id, course_id).
- **certificate_pdfs**: `code` PK, `data` bytea, `size_bytes`, `created_at`.
- **outbox**: igual que purchase.

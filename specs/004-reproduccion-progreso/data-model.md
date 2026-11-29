# Data Model: esquema `progress`

- **enrollments**: `user_id`, `course_id`, `expires_at` null, `updated_at`; PK (user_id, course_id).
- **lesson_progress**: `user_id`, `lesson_id`, `course_id`, `position_s` int, `completed` bool, `updated_at`; PK (user_id, lesson_id); índice (user_id, course_id).
- **progress_events** (particionada por mes en `created_at`): `id` bigserial, `user_id`, `lesson_id`, `position_s`, `created_at`; PK (id, created_at); índice (user_id, created_at).
- **course_completions**: `user_id`, `course_id`, `completed_at`; PK (user_id, course_id).
- **outbox**: igual que purchase (solo `event`).

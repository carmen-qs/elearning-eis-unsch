# Data Model: esquema `notification`

- **sent**: `dedupe_key` text PK, `kind` text, `user_id` uuid null, `status` ('SENDING'|'SENT'), `claimed_at`, `sent_at` null.
- **expirations**: `enrollment_id` uuid PK, `user_id`, `course_id`, `course_slug`, `expires_at`, `notified_at` null; índice parcial (expires_at) WHERE notified_at IS NULL.

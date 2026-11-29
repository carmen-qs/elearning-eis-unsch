# Contratos que consume la web del docente y de la Dirección

- `catalog`: `/teacher/courses…`, `/director/…`, `/categories`, `PUT /reviews/{id}/visibility`.
- `purchase`: `/coupons…`, `GET /admin/metrics` (nuevo).
- `auth`: `/security-events`, `/users/{id}/sessions`, `PUT /users/{id}/role`, `GET /admin/metrics` (nuevo).
- `progress`: `GET /teacher/courses/{id}/stats`, `GET /admin/top-courses` (nuevos).
- `ai-assistant`: `GET /teacher/courses/{id}/frequent-questions`, `GET /admin/frequent-questions` (nuevos).

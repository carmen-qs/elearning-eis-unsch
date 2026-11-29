# Contratos que consume la web del estudiante

`purchase`: `POST /purchases`, `/purchases/quote`, `GET /purchases/me`, `/purchases/{id}`, `POST /enrollments/free`, `GET /enrollments/me`.
`progress`: `POST /playback/courses/{c}/lessons/{l}`, `POST /progress/heartbeat`, `GET /progress/courses/{c}`.
`ai-assistant`: `POST /ai/lessons/{l}/chat` (SSE). `certificate`: `GET /certificates/me`, `/certificates/{code}/pdf`.
`auth`: `POST /login` (`evictedSessions`), `/refresh`; error `SESSION_EVICTED`.

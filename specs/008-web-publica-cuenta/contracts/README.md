# Contratos que consume la web

- `auth`: `POST /register`, `/verify-email`, `/verify-email/resend`, `/login`, `/refresh`, `/logout`, `/password/forgot`, `/password/reset`, `GET /me` (por `/api/auth`).
- `catalog`: `GET /categories`, `/courses`, `/courses/{slug}`, `/courses/{slug}/reviews` (por `/api/catalog`).
- `certificate`: `GET /certificates/verify/{code}` (por `/api/certificate`).

# Tasks: Certificados

`G` = `services/certificate`. Pruebas antes de la implementación; cobertura ≥ 70 % en domain y application.

- [x] T001 Setup: package.json (pdf-lib, qrcode), vitest, prisma, tsconfig, Dockerfile, `.env.example`, compose, nginx, CI
- [x] T002 Esquema Prisma y migración (únicos, bytea)
- [x] T003 [P] Pruebas unitarias de dominio (código, hash canónico, normalización) y del renderizador PDF (PDF válido, contiene el código)
- [x] T004 Dominio, puertos, configuración, adaptadores (Prisma, Redis, HTTP internos, PDF, almacenamiento DB y disco) y arnés
- [x] T005 [P] [US1] Pruebas unitarias e integración de `IssueCertificateUseCase` y el consumidor (idempotencia, concurrencia, reintentos, 404, malformados)
- [x] T006 [US1] Caso de uso, consumidor y outbox con `certificate.issued`
- [x] T007 [P] [US2] Pruebas de `GET /certificates/verify/{code}` (válido, 404 uniforme, alteración, normalización, caché)
- [x] T008 [US2] Verificación pública
- [x] T009 [P] [US3] Pruebas de `GET /certificates/me` y `GET /certificates/{code}/pdf` (dueño, ajeno, PDF real)
- [x] T010 [US3] Lista y descarga
- [x] T011 Contrato Ajv, mensajes en español, README, revisión de seguridad y arquitectura, lint, typecheck, cobertura, PgBouncer

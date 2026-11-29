# Tasks: Notificaciones

`G` = `services/notification-worker`. Pruebas antes de la implementación; cobertura ≥ 70 % en domain y application.

- [x] T001 Setup: package.json (nodemailer), vitest, prisma, tsconfig, Dockerfile, variables, compose (Mailpit), CI
- [x] T002 Esquema y migración
- [x] T003 [P] Pruebas de plantillas (español, escapado HTML, todos los tipos) y del planificador (evento → notificación)
- [x] T004 [P] Pruebas del adaptador SMTP (Mailpit), del falso y de la configuración
- [x] T005 Dominio, puertos, adaptadores y arnés (PostgreSQL, Redis, Mailpit)
- [x] T006 [P] [US1] Pruebas de verificación/recuperación (envío único, concurrencia, reintentos, cola de fallidos sin token)
- [x] T007 [US1] Caso de uso de envío, consumidor multi-stream, reintentos y DLQ
- [x] T008 [P] [US2] Pruebas de compra, certificado y decisión (contacto de auth, título del curso, cuenta inexistente)
- [x] T009 [US2] Planificación de eventos de purchase, certificate y catalog
- [x] T010 [P] [US3] Pruebas del aviso de cierre (3 días, una vez, concurrencia, vencidas y de pago)
- [x] T011 [US3] Registro de expiraciones y trabajo periódico
- [x] T012 Contrato (health), README, revisión de seguridad/arquitectura, lint, typecheck, cobertura, PgBouncer

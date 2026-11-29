# Tasks: Reproducción y Progreso

Rutas: `G` = `services/progress`. Pruebas antes de la implementación; cobertura ≥ 70 % en domain y application.

## Phase 1: Setup

- [ ] T001 `G/package.json`, `vitest.config.ts`, `prisma.config.ts`, `.gitignore`, tsconfig, Dockerfile, variables en `.env.example` y compose, paso de CI `prisma:generate`
- [ ] T002 Esquema Prisma y migración SQL (tablas, particiones mensuales, índices)

## Phase 2: Foundational

- [ ] T003 [P] Pruebas unitarias de dominio (completada ≥ 90 %, avance, posición recortada, mínimo del curso)
- [ ] T004 [P] Pruebas unitarias de `FakeVideoSigner` y `CloudflareStreamSigner` (JWT RS256 verificable, 1 h, sin credenciales reales) y de la configuración
- [ ] T005 Dominio, puertos, configuración, adaptadores (Redis, Prisma, catálogo HTTP, firmante) y arnés de integración
- [ ] T006 Relé del outbox y consumidor de `purchase:events` (grupo `progress`) con pruebas

## Phase 3: US1 Reproducir (P1)

- [ ] T007 [P] [US1] Pruebas unitarias e integración de `POST /playback/lessons/{lessonId}` (403/404/409/200)
- [ ] T008 [US1] Caso de uso, ruta y esquemas

## Phase 4: US2 Latidos y retoma (P1)

- [ ] T009 [P] [US2] Pruebas unitarias de `HeartbeatUseCase` y `FlushProgressUseCase`
- [ ] T010 [P] [US2] Integración: latido 204, lectura inmediata, volcado, sucios concurrentes sin pérdida, sin acceso 403
- [ ] T011 [US2] Casos de uso, rutas, trabajo periódico y particiones mensuales

## Phase 5: US3 Avance y finalización (P2)

- [ ] T012 [P] [US3] Pruebas: `GET /progress/courses/{courseId}`, `course.completed` una sola vez con volcados concurrentes
- [ ] T013 [US3] Caso de uso, ruta, evento

## Phase 6: Pulido

- [ ] T014 [P] Contrato Ajv y mensajes en español; k6 `tests/load/progress-heartbeat.js`; README
- [ ] T015 Lint, typecheck, cobertura, integración (también con PgBouncer), revisión de seguridad y arquitectura

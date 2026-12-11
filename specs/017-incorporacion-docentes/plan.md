# Implementation Plan: Incorporación de docentes

**Branch**: `017-incorporacion-docentes` (sale de `015-video-s3-cloudfront`) | **Date**: 2026-12-11 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/017-incorporacion-docentes/spec.md`

## Summary

La Dirección incorpora docentes de dos maneras:
- por **postulación**: «Enseña en EIS-UNSCH», con aprobación o rechazo y correo de aviso;
- por **invitación**: enlace de un solo uso que vence, con reenvío y revocación.

Además, la Dirección puede:
- **quitar el rol** sin borrar cursos ni compras;
- **transferir cursos** entre docentes conservando todo;
- **retirar cursos** del catálogo;
- marcarlos **«Próximamente»**.

Todas estas acciones quedan **auditadas**. Esta spec también cierra un hueco de calidad: **ningún cambio de un docente
a un curso publicado se ve sin la aprobación de la Dirección**. Eso incluye texto, temario y videos, mediante una
versión en borrador por curso. Por último, una preparación local idempotente deja la demo con 3 docentes nuevos y sin
rastro público de Rosa Tineo.

**Enfoque técnico**: ver [research.md](research.md).
- **auth**: postulaciones, invitaciones y roles, sobre su base de tokens, argon2 y eventos de seguridad.
- **catalog**: transferencias, estados, borradores y diferencias.
- **notification-worker**: tres plantillas de correo nuevas, con el adaptador SES ya existente.
- **Otros servicios**: ajustes acotados en progress, purchase y ai-assistant.
- **web**: pantallas nuevas.

## Technical Context

**Language/Version**: TypeScript estricto, Node 22 (`.nvmrc`)

**Primary Dependencies**: Express, Prisma 7 (SQL crudo en migraciones), zod, ioredis, jose, argon2, Next.js (App Router)
y Tailwind. No se agregan dependencias nuevas.

**Storage**:
- PostgreSQL 16 vía PgBouncer, con los esquemas `auth` y `catalog` (tablas nuevas `teacher_applications`,
  `teacher_invitations` y `course_drafts`).
- Redis 7 para el limitador, los streams `notifications:email` y `catalog:events`, y las cachés.

**Testing**: Vitest (unidad, contrato e integración con Testcontainers), Playwright con fake gateway y axe, y la e2e de
sistema de la 015.

**Target Platform**: contenedores Linux; local con Docker Desktop (fase A) y AWS (fase B, spec 013).

**Project Type**: monorepo de servicios web + app Next.js.

**Performance Goals**:
- Las acciones de la Dirección responden en < 300 ms p95.
- El nuevo nombre tras una transferencia se ve en < 1 min.
- El correo llega en < 1 min p95 (SC-003).

**Constraints**:
- Servicios sin estado.
- Ningún secreto ni token en claro en la base o en los logs.
- Interfaz en español y WCAG 2.1 AA.
- Sin infraestructura nueva (principio X).

**Scale/Scope**:
- Volumen bajo: decenas de solicitudes e invitaciones.
- Alrededor de 9 pantallas nuevas o ampliadas, 3 tablas nuevas y unos 20 endpoints.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principio | Cumplimiento |
|---|---|
| I. Sin estado | Todo el estado está en Postgres (tablas nuevas) o Redis (limitador, streams); nada en memoria ni en disco. ✅ |
| II. Hexagonal | Puertos nuevos: `TeacherApplicationRepository`, `TeacherInvitationRepository`, `CatalogTeacherCourses` (auth → catalog), `TeacherDirectory` (catalog → auth) y `CourseDraftRepository`. Cada uno tiene su adaptador real y uno falso para pruebas. ✅ |
| III. Spec primero | La spec está aprobada; el plan se aprueba antes de las tareas. ✅ |
| IV. Prueba primero | Cada tarea de implementación va precedida de su prueba; hay integración por endpoint y una prueba de solo anexar en la auditoría. ✅ |
| V. Contratos primero | [contracts/](contracts/) → `openapi.yaml` de auth, catalog y purchase antes del código. ✅ |
| VI. Datos | Un esquema por servicio; auth ↔ catalog solo por API interna con `X-Internal-Token`; migraciones versionadas; todo pasa por PgBouncer. ✅ |
| VII. Seguridad | Token de invitación con 256 bits de entropía, guardado solo como SHA-256; límite de intentos; argon2; el rol nunca se asigna a otro correo; validación zod en el borde; auditoría de solo anexar. ✅ |
| VIII. UX | Interfaz en español; axe en modo claro y oscuro; responsive. ✅ |
| IX. Observabilidad | Logger pino compartido con `requestId`, sin tokens ni enlaces en los logs. ✅ |
| X. Simplicidad | Sin servicios ni infraestructura nuevos. Única complejidad: el borrador de cursos vivos, justificado abajo. ✅ |

**Re-check post-design**: sin violaciones nuevas. Las dependencias auth ↔ catalog son por API interna; si el otro
servicio no responde, la petición falla con 503, sin datos inconsistentes.

## Project Structure

### Documentation (this feature)

```text
specs/017-incorporacion-docentes/
├── spec.md
├── plan.md              # este archivo
├── research.md          # R-01 … R-13
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── auth-onboarding.md
│   ├── catalog-courses.md
│   └── other-services.md
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks (después de aprobar este plan)
```

### Source Code (repository root)

```text
services/auth/
├── prisma/migrations/2026121700000x_teacher_onboarding/     # tablas, enums, role_changes.source, REVOKE
├── src/domain/{teacher-application,teacher-invitation}.ts   # reglas puras: validación, estados, reintento a 30 días
├── src/application/ports/{teacher-application-repository,teacher-invitation-repository,catalog-teacher-courses}.ts
├── src/application/use-cases/teacher-onboarding/            # submit/approve/reject, invite/resend/revoke/accept,
│                                                            #   remove-teacher-role, list-*, onboarding-events
├── src/infrastructure/prisma/{teacher-application,teacher-invitation}-repository.ts
├── src/infrastructure/catalog/http-catalog-teacher-courses.ts
├── src/http/routes/{teacher-applications,teacher-invitations,director-teachers}.routes.ts
└── openapi.yaml, tests/{unit,integration}

services/catalog/
├── prisma/migrations/2026121700000x_course_drafts_coming_soon/  # enum coming_soon, course_drafts, staged, FK, REVOKE
├── src/domain/{course-draft,course-diff,course-status}.ts       # documento, diferencias y transiciones puras
├── src/application/use-cases/director/{transfer-course,change-course-status,get-submission-diff,list-audit}.ts
├── src/application/use-cases/teacher/{update-course,replace-syllabus,submit-course,…}.ts  # escriben en el borrador si el curso está vivo
├── src/application/use-cases/video/jobs.ts                      # ready → staged en cursos vivos
├── src/infrastructure/auth/http-teacher-directory.ts
└── openapi.yaml, tests/{unit,integration}

services/purchase/       # COURSE_NOT_AVAILABLE para estados distintos de published
services/progress/       # include=draft para dueño y Dirección; inscritos en cursos retirados
services/ai-assistant/   # lesson.video.staged → VTT sin RAG; ready reutiliza la transcripción
services/notification-worker/src/domain/templates.ts         # 3 correos nuevos

apps/web/src/app/{ensena,invitacion/[token],direccion/docentes}/
apps/web/src/components/{TeacherOnboarding,DirectorTeachers,DraftBanner,SubmissionDiff}.tsx
apps/web/e2e/{incorporacion,revision-cambios,proximamente}.spec.ts, e2e/fake-gateway.mjs

scripts/demo/fase-a-docentes.mjs     # preparación local idempotente (US6); se niega a correr fuera de localhost
docs/adr/ADR-025-incorporacion-docentes-y-revision-de-cambios.md
```

**Structure Decision**: se respeta la estructura hexagonal existente de cada servicio. Las funciones nuevas viven en
auth (cuentas y roles) y en catalog (cursos). No se crean servicios ni paquetes nuevos. ADR-024 queda reservado para el
pulido de la spec 015, por eso esta usa ADR-025.

## Fases de implementación (orden propuesto para tasks.md)

1. **Base**:
   - contratos en `openapi.yaml`;
   - migraciones de auth y catalog;
   - `profile` con `role`;
   - endpoints internos (`teachers/{id}/courses`, `include=draft`).
2. **US7 Revisión de todo cambio (P1)**: va primero porque cambia el comportamiento de edición en el que se apoyan
   US3 y US6.
   - `course_drafts`, diferencias, videos `staged`;
   - progress `include=draft`, ai-assistant `staged`;
   - pantallas del docente y de la Dirección.
3. **US2 Invitación y rol (P1)**:
   - invitar, aceptar, reenviar, revocar y quitar el rol (con la consulta al catálogo);
   - correos;
   - pantallas `/invitacion` y `/direccion/docentes`.
4. **US1 Postulación (P1)**:
   - solicitudes, aprobación y rechazo, correos;
   - `/ensena`;
   - cierre por invitación (`approved_by_invitation`).
5. **US3 Transferencia (P2)**: transferir; progress `fresh` para el docente; caché pública; pantalla.
6. **US4 Auditoría (P2)**: eventos nuevos, solo anexar y pestaña Historial (los eventos ya se registran en cada fase;
   aquí van la consulta y la interfaz).
7. **US5 «Próximamente» y retiro (P3 / FR-041)**: estados, purchase 409, progress para inscritos de cursos retirados,
   etiqueta.
8. **US6 Datos demo (P2)**:
   - script de la fase A, **pidiendo los 3 nombres a la usuaria en esa tarea**;
   - borrado de los 2 certificados de prueba;
   - verificación de que «Rosa Tineo» no aparece en ninguna página pública.
9. **Pulido**: ADR-025, README de auth y catalog, e2e de sistema ampliada, rebuild de las imágenes una a una.

Cada fase cierra con sus pruebas en verde, un commit en inglés (Conventional Commits, scope por servicio) y un resumen
corto. No hay push sin avisar.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| US7 cambia el comportamiento de edición de spec 002 (FR-013) y de 015; las e2e y pruebas existentes que esperan publicación inmediata fallarán | Actualizarlas en la fase 2 como parte del cambio de comportamiento; anotar en ADR-025 que FR-013 de la 002 queda reemplazada |
| Quitar la FK de `lesson_videos` | Validación en la aplicación con pruebas de integración y limpieza de huérfanos con el trabajo existente |
| Un JWT viejo con rol `teacher` vale hasta 15 min tras quitar el rol | Revocar las sesiones al quitar el rol; quitar el rol exige no tener cursos activos (R-04) |
| ai-assistant ingiere en el RAG contenido no aprobado | Evento `staged` separado; prueba de que `staged` no crea chunks |
| Fallo entre servicios (auth ↔ catalog) | 503 claro y sin efectos parciales; las acciones se ordenan para que la consulta remota ocurra antes de escribir |

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Versión en borrador (`course_drafts` con documento JSON) y quitar la FK de `lesson_videos` | El punto 5 aprobado exige que ningún cambio, videos incluidos, llegue a los alumnos sin la Dirección. Con tablas vivas eso no se puede garantizar | Las filas sombra con indicador `draft` exigen filtrar cada consulta pública (riesgo alto de fuga). Versionar todas las tablas es mucho más complejo. Bloquear la edición de cursos publicados impediría corregirlos |

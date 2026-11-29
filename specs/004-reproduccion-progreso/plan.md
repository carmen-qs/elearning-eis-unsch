# Implementation Plan: Reproducción y Progreso

**Branch**: `004-reproduccion-progreso` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

## Summary

Servicio `services/progress` hexagonal y sin estado. **Ruta caliente (latido)**: JWT local → acceso en
Redis (copia de la proyección, 60 s) → temario en Redis (5 min) → `HSET` de la posición + `SADD` a un
conjunto de sucios → 204. **Ruta fría**: un trabajo cada 30 s vuelca los sucios a PostgreSQL con un
UPSERT por lote, anota `progress_events` (particionada por mes), calcula el avance y emite
`course.completed` por outbox. La reproducción firma una URL de Cloudflare Stream de 1 h con un puerto
`VideoSigner` (JWT RS256 local). La inscripción llega por `purchase:events` (grupo `progress`).

## Technical Context

TypeScript 5.9 estricto, Node 22, Express 5, Zod 4, Prisma 7.10.1 + adapter-pg, `jose` (firma del
token de Stream y verificación JWT), ioredis vía `@eis/shared`. PostgreSQL esquema `progress`
(por PgBouncer); Redis para latidos, caché y streams. Pruebas: Vitest + Supertest + Testcontainers;
k6 para SC-001.

## Constitution Check

| Principio     | Cumplimiento                                                                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| I Sin estado  | Latidos y cachés en Redis; el volcado usa reclamo con versión (varias instancias seguras)                                                          |
| II Hexagonal  | Puertos `VideoSigner`, `CourseOutline`, `HeartbeatStore`, `ProgressRepository`, `AccessStore`, `Outbox`, `Clock`; adaptador real y falso del video |
| III–V         | spec → plan → tareas; pruebas primero; `openapi.yaml` completo                                                                                     |
| VI Datos      | Esquema propio `progress`, migraciones, PgBouncer; el temario viene de la API interna del catálogo, no de su base                                  |
| VII Seguridad | Zod en el borde; solo estudiantes con acceso; UID de video nunca expuesto; token interno en servicio a servicio                                    |
| VIII UX       | Mensajes en español                                                                                                                                |
| IX            | Logs JSON con id de petición, `/health`                                                                                                            |
| X Simplicidad | Sin colas externas ni SDK: Redis + temporizadores en proceso; ver ADR-018                                                                          |

## Project Structure

`services/progress/{openapi.yaml,prisma/,src/{domain,application,infrastructure,http},tests/}`;
cambios en `services/catalog` (ya hechos: UID por clase y temario interno), `infra/`, `.env.example`.

## Decisiones autónomas del plan

- **DA-P1** Claves Redis: `progress:acc:{uid}:{cid}` (acceso, 60 s), `progress:outline:{cid}` (temario, 300 s),
  `progress:hb:{uid}:{lid}` (hash `p`=posición, `c`=completada, `v`=versión, `cid`, `t`), `progress:dirty` (conjunto).
  Detalle en `contracts/redis-and-events.md`.
- **DA-P2** Volcado: `SSCAN`/`SPOP` no; se leen hasta 500 miembros de `progress:dirty`, se hace UPSERT por lote y se
  confirma cada uno con un script Lua que solo lo quita si la versión no cambió (no pierde latidos que lleguen durante el volcado).
- **DA-P3** `course.completed` por `INSERT ... ON CONFLICT DO NOTHING` en `progress.course_completions` dentro de la
  transacción que escribe el outbox: la unicidad garantiza una sola emisión (SC-004).
- **DA-P4** Particiones mensuales de `progress_events`: se crean las de este mes y los dos siguientes al arrancar y cada 24 h.
- **DA-P5** Posición de retoma = la guardada; si la clase quedó completada, se reinicia en 0 (el reproductor decide).

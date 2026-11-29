# Implementation Plan: Notificaciones

**Branch**: `007-notificaciones` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

## Summary

`services/notification-worker`: un consumidor multi-stream (grupo `notification-worker`) → `NotificationPlanner`
(evento → notificación o descarte) → `SendNotificationUseCase` (resolución del correo, plantilla en español,
reclamo de deduplicación, envío, marca) con reintentos por mensaje y cola de fallidos. Un trabajo periódico avisa los
cierres próximos. HTTP solo para `/health`.

## Technical Context

TypeScript 5.9 estricto, Node 22, Express 5 (solo health), Zod 4, Prisma 7.10.1, `nodemailer`, ioredis vía shared.
PostgreSQL esquema `notification`; Redis (streams, intentos). Pruebas: Vitest + Testcontainers (PostgreSQL, Redis,
**Mailpit** como SMTP real de pruebas).

## Constitution Check

| Principio     | Cumplimiento                                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| I Sin estado  | Intentos y streams en Redis; deduplicación y avisos en PostgreSQL; varias instancias seguras (reclamo y `SKIP LOCKED`)                               |
| II Hexagonal  | Puertos `EmailSender`, `UserContacts`, `CourseTitles`, `SentLog`, `ExpirationStore`, `AttemptCounter`, `DeadLetter`, `Clock`; adaptador real y falso |
| III–V         | spec → plan → tareas; pruebas primero; `openapi.yaml` (health)                                                                                       |
| VI Datos      | Esquema propio `notification`; correos y títulos por API interna/pública                                                                             |
| VII Seguridad | HTML escapado; sin correos ni tokens en logs ni en la cola de fallidos; token de servicio; SMTP por variables                                        |
| X Simplicidad | Sin proveedor de colas: Redis Streams + tabla; Mailpit en desarrollo                                                                                 |

## Decisiones autónomas del plan

- **DA-P1** Un único consumidor lee los cuatro streams con una sola llamada `XREADGROUP` (más `XAUTOCLAIM` por stream).
- **DA-P2** Los correos de auth traen `to` y `link`: se usan en memoria y nunca se persisten; la deduplicación usa el id del mensaje del stream.
- **DA-P3** Plantillas como funciones puras `(vars) → {subject, text, html}` en `domain/templates.ts`.

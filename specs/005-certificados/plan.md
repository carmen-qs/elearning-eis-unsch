# Implementation Plan: Certificados

**Branch**: `005-certificados` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

## Summary

Servicio `services/certificate` hexagonal y sin estado. Un consumidor del stream `progress:events`
(grupo `certificate`) llama a `IssueCertificateUseCase`: resuelve nombre (auth interno) y curso (catálogo
interno), genera código y hash, produce el PDF (pdf-lib + qrcode) y, en una transacción, inserta el
certificado (único por estudiante y curso) y el evento `certificate.issued` en el outbox. API: verificación
pública, lista propia y descarga del PDF.

## Technical Context

TypeScript 5.9 estricto, Node 22, Express 5, Zod 4, Prisma 7.10.1, pdf-lib, qrcode, ioredis vía shared.
PostgreSQL esquema `certificate`; Redis para el stream. Pruebas: Vitest, Supertest, Testcontainers.

## Constitution Check

| Principio     | Cumplimiento                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| I Sin estado  | PDF en PostgreSQL; el disco solo en desarrollo y prohibido en producción                                                                 |
| II Hexagonal  | Puertos `UserDirectory`, `CourseDirectory`, `PdfRenderer`, `PdfStorage`, `CodeGenerator`, `Outbox`, `Clock` con adaptadores real y falso |
| III–V         | spec → plan → tareas; pruebas primero; `openapi.yaml` completo                                                                           |
| VI Datos      | Esquema propio; nombres y títulos por API interna, no por bases ajenas                                                                   |
| VII Seguridad | Zod; descarga solo del dueño; verificación pública sin datos internos; tokens de servicio; código con 60 bits                            |
| X Simplicidad | Sin almacenamiento de objetos externo: bytea (≈ 30 KB)                                                                                   |

## Project Structure

`services/certificate/{openapi.yaml,prisma/,src/{domain,application,infrastructure,http},tests/}`; cambios ya hechos en
`auth` (perfil interno) y `catalog` (título/docente en el temario interno).

## Decisiones autónomas del plan

- **DA-P1** Reintentos: si `auth` o el catálogo no responden se lanza el error y el mensaje queda pendiente en el grupo
  (`XAUTOCLAIM` lo reclama tras 60 s); un 404 de cualquiera de los dos se descarta con registro.
- **DA-P2** `certificate_pdfs` separada de `certificates` para no leer `bytea` en los listados.
- **DA-P3** El PDF se almacena antes de insertar el certificado; si el proceso cae entre ambos queda un PDF huérfano inofensivo.

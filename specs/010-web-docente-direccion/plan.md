# Implementation Plan: Web del docente y de la Dirección

**Branch**: `010-web-docente-direccion` | **Date**: 2026-11-29 | **Spec**: [spec.md](spec.md)

## Summary

Backend: 6 endpoints agregados y de solo lectura (auth, purchase, progress ×2, ai-assistant ×2) con pruebas de
integración y contrato; `teacherId` en el temario interno. Web: `/docente/**` y `/direccion/**` de cliente con
`RequireRole`, formularios accesibles y E2E hermético con el gateway simulado ampliado.

## Constitution Check

| Principio     | Cumplimiento                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| II Hexagonal  | Cada servicio añade un puerto de lectura (`MetricsReader`, `StatsReader`, `QuestionStats`, `CourseOwners`) con adaptador Prisma/HTTP |
| VI Datos      | Solo lecturas agregadas del propio esquema; la propiedad del curso se pregunta por la API interna del catálogo                       |
| VII Seguridad | Rol y propiedad comprobados en el servicio (404 uniforme para lo ajeno); estadísticas anónimas; sin PII                              |
| VIII UX       | Español, WCAG 2.1 AA, 360 px, estados de carga/vacío/error                                                                           |
| X Simplicidad | Sin librerías nuevas; consultas SQL agregadas                                                                                        |

## Decisiones autónomas del plan

- **DA-P1** Rutas: `/docente`, `/docente/nuevo`, `/docente/[courseId]`; `/direccion` (métricas), `/direccion/revision`, `/direccion/categorias`, `/direccion/cupones`, `/direccion/resenas`, `/direccion/seguridad`.
- **DA-P2** El editor guarda por secciones (datos, temario, video) para que un conflicto afecte a una sola.

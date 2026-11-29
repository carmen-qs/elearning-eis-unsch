# Implementation Plan: Web del estudiante

**Branch**: `009-web-estudiante` | **Date**: 2026-11-29 | **Spec**: [spec.md](spec.md)

## Summary

Páginas de cliente (la sesión vive en memoria) bajo `apps/web`: `/comprar/[slug]`, `/mis-cursos`, `/aprender/[slug]`,
`/mis-compras`, `/mis-certificados`. Un `authedApi` renueva el token y gestiona `SESSION_EVICTED`; utilidades puras
(`sse`, `citations`, `checkout-state`) con pruebas unitarias; E2E con el gateway simulado ampliado.

## Technical Context

Next 16 / React 19, `hls.js`, Vitest (utilidades), Playwright + axe (6 flujos, escritorio y 360 px).

## Constitution Check

| Principio     | Cumplimiento                                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| VII Seguridad | Sin datos de tarjeta en nuestros servicios; token de acceso solo en memoria; PDF por `Blob` con sesión; `next` validado |
| VIII UX       | Español, WCAG 2.1 AA (axe), foco gestionado en la hoja inferior, estados de carga/vacío/error                           |
| X Simplicidad | Sin librería de estado ni de UI; un contexto y utilidades puras                                                         |

## Decisiones autónomas del plan

- **DA-P1** Ruta del reproductor: `/aprender/[slug]?clase=<lessonId>` (una sola página con el temario lateral).
- **DA-P2** Estado del checkout como máquina pura (`checkout-state.ts`) probada sin navegador.
- **DA-P3** Cabecera con enlaces de estudiante solo con sesión.

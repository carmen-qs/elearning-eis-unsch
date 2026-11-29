# Implementation Plan: Web pública y cuenta

**Branch**: `008-web-publica-cuenta` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

## Summary

`apps/web` (Next.js App Router, React 19, Tailwind 4). Componentes de servidor para lo público y cacheable (inicio,
catálogo, detalle, verificación de certificados) y componentes de cliente para sesión y formularios. Un cliente
HTTP único (`lib/api.ts`) traduce errores del servidor al `ApiError`. Playwright + axe contra un gateway simulado.

## Technical Context

TypeScript 5.9 estricto, Next 16, React 19, Tailwind 4, Vitest (lib), Playwright + `@axe-core/playwright` (E2E y
accesibilidad). Sin librerías de UI ni de formularios (simplicidad, principio X).

## Constitution Check

| Principio     | Cumplimiento                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------- |
| I Sin estado  | La web no guarda sesión en el servidor; el token vive en memoria del navegador                      |
| VII Seguridad | Sin `localStorage`; `next` validado; React escapa por defecto; cabeceras de seguridad; sin secretos |
| VIII UX       | Español, WCAG 2.1 AA verificado con axe, responsive desde 360 px, estados de carga/vacío/error      |
| X Simplicidad | Sin estado global ni librerías extra: un contexto de sesión y utilidades puras                      |

## Estructura

`apps/web/src/{app,components,lib}`, `apps/web/e2e/{fake-gateway.mjs,*.spec.ts}`, `playwright.config.ts`, `vitest.config.ts`.

## Decisiones autónomas del plan

- **DA-P1** Rutas en español: `/cursos`, `/cursos/[slug]`, `/registro`, `/ingresar`, `/verificar-correo`, `/recuperar`, `/restablecer`, `/verificar` y `/verificar/[codigo]`.
- **DA-P2** Los formularios de cliente validan lo evidente (campo vacío, correo, longitud) y delegan el resto al servidor.
- **DA-P3** E2E con `next build && next start` y gateway simulado en el puerto 8099 (variables `GATEWAY_URL` y `GATEWAY_INTERNAL_URL`).

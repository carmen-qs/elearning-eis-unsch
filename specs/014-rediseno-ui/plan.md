# Implementation Plan: Rediseño de la interfaz web (moderno y vibrante, modo claro y oscuro)

**Branch**: `014-rediseno-ui` | **Date**: 2026-12-09 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/014-rediseno-ui/spec.md`

## Summary

Rediseñar `apps/web` con un **sistema de diseño compartido**: tokens semánticos como variables CSS
(con valores de claro y oscuro) registrados en Tailwind 4, fuentes Plus Jakarta Sans + Inter con
`next/font`, y un juego de componentes (`Button`, `Card`, `Chip`, `Badge`, `Alert`, `ProgressBar`,
`ThemeToggle`, `DotField`, `CourseCard`, `CitationChip`…). Todas las pantallas se migran a esos
tokens/componentes sin tocar lógica, rutas ni llamadas a la API. El modo oscuro se aplica con
`html[data-theme]` fijado por un script en línea antes del primer pintado. La prueba axe existente
pasa a revisar cada ruta en claro y en oscuro. Aparte: precios de demostración 10–49 con compra
verificada en Culqi (integración), y capturas antes/después.

## Technical Context

**Language/Version**: TypeScript 5.9 (estricto), Node 22

**Primary Dependencies**: Next.js 16 (App Router), React 19, Tailwind CSS 4, `next/font/google`
(incluido en Next). **Sin dependencias nuevas.**

**Storage**: `localStorage['eis-tema']` en el navegador (preferencia del visitante, no es estado del
servidor). Sin cambios en Postgres/Redis.

**Testing**: Vitest (funciones puras y regla de tokens), Playwright + `@axe-core/playwright`
(suite e2e existente con axe en ambos modos + pruebas nuevas de tema y rediseño).

**Target Platform**: navegadores modernos; escritorio y móvil desde 360 px.

**Project Type**: aplicación web (frontend del monorepo).

**Performance Goals**: fondo animado ≤ ~5 % de un núcleo, 0 % en segundo plano; sin salto de diseño
por fuentes (`next/font` con `size-adjust`); el catálogo sigue con su caché de 60 s (no se vuelve
dinámico por el tema).

**Constraints**: sin cambios de funcionalidad, rutas, textos de negocio ni APIs; WCAG 2.1 AA en
ambos modos; textos en español; nada en AWS.

**Scale/Scope**: 27 rutas (`src/app/**/page.tsx` + error y 404), 17 componentes (~4 600 líneas),
~200 clases de color a migrar.

## Ajustes a la paleta (aprobados por la estudiante el 2026-12-09)

El cálculo de contraste (research R-004) encontró tres puntos donde la paleta dada no alcanza AA en
texto pequeño. Propuesta mínima, casi imperceptible:

1. **Texto de Programación** #C23A18 sobre #FFE3D9 da 4,41:1 (< 4,5). → usar **#B23414** (5,08:1).
2. **Verde #0E8A62** como texto sobre blanco da 4,35:1. → se usa solo como **relleno** (barra de
   progreso, contraste no textual ≥ 3:1) y el texto de éxito usa **#0B7352** (5,85:1).
3. **Borde #ECE9F7** (1,2:1) sirve para tarjetas, no para campos de formulario (WCAG 1.4.11 pide
   3:1). → los campos usan **#8A84A8** en claro (3,53:1) y **#7A7399** en oscuro (3,83:1).

Los valores del modo oscuro que no se dieron (categorías, avisos de error/éxito/información, foco)
están en [data-model.md](./data-model.md) y research R-005.

## Decisiones de diseño (resumen)

| Tema               | Decisión                                                                                                  | Detalle                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Tokens             | variables CSS + `@theme inline`                                                                           | R-001                                                                                                    |
| Tema sin parpadeo  | script en línea en `<head>` + `data-theme`; CSS `prefers-color-scheme` sin JS                             | R-002                                                                                                    |
| Fuentes            | `next/font/google`, autoalojadas al compilar                                                              | R-003                                                                                                    |
| axe en ambos modos | `expectAccessible` analiza claro y oscuro                                                                 | R-006                                                                                                    |
| Puntos animados    | canvas 30 fps, pausa por visibilidad/IntersectionObserver/movimiento reducido                             | R-007                                                                                                    |
| Tarjeta            | enlace estirado + «Ver curso» visual (una parada de teclado)                                              | R-008                                                                                                    |
| Categorías         | `categoryStyle(slug)` estable + ícono SVG                                                                 | R-009                                                                                                    |
| «No se trató»      | detección por texto exacto en la web                                                                      | R-010                                                                                                    |
| Portada            | hero con puntos + buscador grande + «Explorar los cursos» (se mantiene, lo usa la e2e) + chips + tarjetas | DA-003                                                                                                   |
| `/cursos`          | banda de título en primario sin animación, chips sobre resultados, formulario de filtros restilado        | DA-003                                                                                                   |
| Clase              | grid `video                                                                                               | asistente`; temario debajo del video; barra verde en el encabezado; hoja inferior en móvil igual que hoy | DA-007 |
| Encabezado         | logo (marca SVG + «EIS-UNSCH Cursos»), navegación igual, botón luna/sol; superficie con borde inferior    | FR-006                                                                                                   |

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principio              | Estado | Nota                                                                                                                        |
| ---------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------- |
| I. Sin estado          | ✅     | El tema vive en el navegador del visitante; ningún servicio guarda estado nuevo.                                            |
| II. Hexagonal          | ✅ N/A | Solo cambia la web; la lógica pura (tema, categorías, puntos) va en `src/lib`, separada de los componentes.                 |
| III. Spec primero      | ✅     | spec → plan → tasks → analyze; **implementación solo tras aprobación de la estudiante**.                                    |
| IV. Prueba primero     | ✅     | Cada fase empieza por pruebas que fallan: Vitest (funciones puras, regla de tokens) y e2e (tema, rediseño, axe en oscuro).  |
| V. Contratos           | ✅     | No cambia ninguna API; `openapi.yaml` intactos. Contrato de componentes en `contracts/ui-components.md`.                    |
| VI. Datos              | ✅     | Los precios de demo se cambian por la API del catálogo (flujo docente + Dirección), nunca tocando la base de otro servicio. |
| VII. Seguridad         | ✅     | Sin secretos; el script en línea es estático (sin datos del usuario). Llaves de Culqi solo en `.env`, nunca impresas.       |
| VIII. UX               | ✅     | Español, WCAG 2.1 AA en ambos modos verificado automáticamente, responsive 360 px.                                          |
| IX. Observabilidad     | ✅ N/A | Sin cambios en servicios.                                                                                                   |
| X. Simplicidad y costo | ✅     | Sin dependencias nuevas; canvas propio de ~120 líneas en vez de librería de partículas; nada en AWS.                        |

Post-diseño: sin violaciones; Complexity Tracking vacío.

## Project Structure

### Documentation (this feature)

```text
specs/014-rediseno-ui/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/ui-components.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks
```

### Source Code (repository root)

```text
apps/web/
├── src/app/
│   ├── globals.css            # tokens claro/oscuro, @theme inline, base, foco, esqueletos
│   ├── layout.tsx             # fuentes, script de tema, encabezado y pie nuevos
│   ├── page.tsx               # portada: hero + puntos + buscador + chips + tarjetas
│   ├── cursos/page.tsx        # banda de título, chips, filtros
│   └── …/page.tsx             # resto de rutas: solo clases → tokens/componentes
├── src/components/
│   ├── ui.tsx                 # Button, buttonClass, Field, SelectField, TextArea, Card, Chip, Badge, Alert, ProgressBar, PageTitle
│   ├── ThemeToggle.tsx        # nuevo
│   ├── DotField.tsx           # nuevo
│   ├── CategoryChips.tsx      # nuevo
│   ├── CategoryIcon.tsx       # nuevo (SVG en línea)
│   ├── CourseCard.tsx         # rediseñada
│   ├── Header.tsx, Learn.tsx, AssistantPanel.tsx, Checkout.tsx, MyLists.tsx,
│   │   TeacherPages.tsx, DirectorPages.tsx, AuthForms.tsx, Filters.tsx, …  # migrados
├── src/lib/
│   ├── theme.ts               # nuevo: resolveTheme, themeInitScript, THEME_KEY
│   ├── category-style.ts      # nuevo
│   ├── dots.ts                # nuevo: dotCount, stepDots
│   └── citations.ts           # + isNotCoveredAnswer
├── tests/
│   ├── theme.test.ts, category-style.test.ts, dots.test.ts, design-tokens.test.ts  # nuevos
│   └── student-lib.test.ts    # + isNotCoveredAnswer
└── e2e/
    ├── helpers.ts             # expectAccessible en claro y oscuro
    ├── tema.spec.ts           # nuevo
    └── rediseno.spec.ts       # nuevo
docs/roadmap-specs.md          # 014 = rediseño, 015 = observabilidad/k6
docs/adr/ADR-022-sistema-de-diseno-y-modo-oscuro.md   # nuevo
.local-evidencias/             # (no versionado) cap-ui.mjs, cpu-puntos.mjs, precios-demo.mjs, culqi-10.mjs, ui/
```

**Structure Decision**: solo cambia `apps/web` (más docs). Los scripts de evidencias y datos de
demostración quedan en `.local-evidencias/` (excluido de git).

## Fases de implementación (un commit por fase, en inglés)

El detalle y el orden exactos están en [tasks.md](./tasks.md).

0. **Capturas «antes»** (sin commit; nada de la interfaz cambia aún). Requiere la pila local arriba.
1. **Base + US1: sistema de diseño en todas las rutas** — pruebas de `theme`, regla de tokens,
   `tema.spec.ts` y axe en ambos modos (en rojo); tokens, fuentes, script de tema, `ThemeToggle`,
   componentes de `ui.tsx`, encabezado y pie; migración de todas las pantallas a tokens.
   Commit `feat(web): add design system tokens, fonts and dark mode to all pages`.
2. **US2 Catálogo** — pruebas de `categoryStyle`, `dots`, `rediseno.spec` (catálogo) en rojo;
   portada, `/cursos`, `CourseCard`, chips, `DotField`, detalle del curso.
   Commit `feat(web): redesign catalog with hero, animated dots, category chips and cards`.
3. **US3 Clase y asistente** — pruebas de `isNotCoveredAnswer` y e2e de clase en rojo; layout de
   clase, `ProgressBar`, burbujas, `CitationChip`, aviso ámbar.
   Commit `feat(web): redesign lesson page and assistant panel`.
4. **US4 Precios de demo y Culqi** — guion local, aprobación, compra de S/ 10 (sin commit: datos
   locales no versionados).
5. **US5 + pulido** — capturas «después», medición de CPU, ADR-022, README, lint/typecheck/e2e.
   Commit `docs(web): add design system ADR and README`.

Las compilaciones se hacen una a la vez (nunca en paralelo).

## Riesgos

- **Selectores de la e2e**: la portada debe conservar el enlace «Explorar los cursos» y el enlace de
  categoría «Programación»; el asistente sigue con el botón «Preguntar al asistente» / «Ocultar el
  asistente». Se revisan antes de cada fase.
- **Chips con el mismo nombre que opciones del selector** en `/cursos`: los chips son enlaces y el
  selector es `<select>`, no colisionan en `getByRole`.
- **Fuentes en Docker/CI**: la compilación necesita red para descargarlas (ya la necesita).
- **Imagen web en la pila local**: solo se reconstruye el servicio `web`; las demás imágenes siguen
  como están.

## Complexity Tracking

Sin violaciones que justificar.

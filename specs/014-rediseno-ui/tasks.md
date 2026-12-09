---
description: 'Tareas del rediseño de la interfaz web (014)'
---

# Tasks: Rediseño de la interfaz web (moderno y vibrante, modo claro y oscuro)

**Input**: Design documents from `/specs/014-rediseno-ui/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ui-components.md, quickstart.md

**Tests**: obligatorias (constitución IV, prueba primero; spec FR-014, FR-015, SC-002 a SC-004). En cada
fase las pruebas se escriben primero y deben fallar antes de implementar.

**Organization**: por historia de usuario. Todas las rutas de código son relativas a `apps/web/`
salvo que se indique otra cosa. `.local-evidencias/` no se versiona.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: se puede hacer en paralelo (archivos distintos, sin dependencias pendientes)
- **[Story]**: historia de usuario (US1…US5)

---

## Phase 1: Setup (evidencias «antes»)

**Purpose**: dejar constancia de la interfaz actual antes de cambiar cualquier archivo de la interfaz (DA-011).

- [x] T001 Actualizar `docs/roadmap-specs.md`: 014 = rediseño UI, 015 = observabilidad y k6 (antes 014)
- [x] T002 Crear el guion de capturas `.local-evidencias/cap-ui.mjs` (no versionado) según research R-012: un Chromium, rutas públicas, de estudiante, docente y Dirección, escritorio 1366×820 y móvil 360×740, claro y oscuro (`colorScheme` + `localStorage['eis-tema']`), salida `.local-evidencias/ui/$FASE/<pantalla>-<claro|oscuro>[-movil].png`
- [x] T003 Comprobar que la pila local responde (`docker ps`; si no, pedir a la estudiante que abra Docker Desktop) y que la web en http://localhost:8080 es la de `main` (la spec 013 no cambió `apps/web`)
- [x] T004 [US5] Ejecutar `FASE=antes node .local-evidencias/cap-ui.mjs` y revisar que hay una captura por pantalla y modo en `.local-evidencias/ui/antes/`

**Checkpoint**: capturas «antes» completas; desde aquí se puede tocar la interfaz.

---

## Phase 2: Foundational (sistema de diseño base)

**Purpose**: tokens, fuentes, tema sin parpadeo y componentes compartidos; bloquea todas las historias.

**⚠️ CRITICAL**: ninguna pantalla se migra hasta terminar esta fase.

### Pruebas primero

- [x] T005 [P] Prueba unitaria `tests/theme.test.ts`: `resolveTheme` (data-model.md Tema.guardado, Tema.prefiereOscuro → Tema.efectivo) y que `themeInitScript()` contiene la clave `eis-tema`, usa `try/catch` y fija `data-theme` y `color-scheme` (debe fallar)
- [x] T006 [P] Prueba unitaria `tests/design-tokens.test.ts`: `globals.css` define cada token de data-model.md «Token de diseño» con sus valores de claro y oscuro (★ exactos y ◇ ajustados), y una lista de archivos migrados no contiene colores de paleta de Tailwind (`slate|gray|blue|red|green|amber|indigo`-N), `bg-white`, `text-white` ni hexadecimales (excepción `bg-black` del video). Al inicio la lista incluye solo `src/app/layout.tsx`, `src/components/ui.tsx`, `src/components/Header.tsx` y `src/components/ThemeToggle.tsx`; cada fase la amplía hasta cubrir todo `src/` (debe fallar)
- [x] T007 [P] Prueba e2e `e2e/tema.spec.ts`: por defecto sigue `prefers-color-scheme` (emulateMedia claro/oscuro); el botón «Activar modo oscuro» cambia `html[data-theme]` a `dark` y su nombre a «Activar modo claro»; la elección persiste tras recargar y al navegar; con elección guardada `dark` y sistema claro, en `domcontentloaded` ya hay `data-theme="dark"` y el fondo del `body` es #0F0D1C (sin parpadeo, SC-004); con almacenamiento que lanza error el botón sigue funcionando (debe fallar)
- [x] T007b [P] Prueba e2e en `e2e/tema.spec.ts` (hueco del analyze): en la portada, `/cursos`, `/ingresar` y una clase, todo `button`, `input[type=submit]` y enlace con aspecto de botón visible mide ≥ 44 px de alto (`boundingBox`) en escritorio y en 360 px (FR-005) (debe fallar donde aún no se cumple)
- [x] T007c [P] Prueba e2e en `e2e/tema.spec.ts` (hueco del analyze): con viewport de 1280 px y zoom al 200 % simulado (`deviceScaleFactor` 1 con viewport de 640×400, equivalente CSS) en portada, `/cursos`, detalle, `/ingresar`, `/mis-cursos` y una clase, sin desplazamiento horizontal (`expectNoHorizontalScroll`) y sin texto cortado en el encabezado (WCAG 1.4.4/1.4.10)
- [x] T008 Cambiar `e2e/helpers.ts` → `expectAccessible(page)` analiza con axe en el tema actual, cambia `data-theme` al contrario, espera dos cuadros, vuelve a analizar y restaura; los mensajes indican el modo de cada violación (research R-006)

### Implementación

- [x] T009 Crear `src/lib/theme.ts` con `THEME_KEY = 'eis-tema'`, `resolveTheme` y `themeInitScript` (data-model.md Tema) hasta que T005 pase
- [x] T010 Reescribir `src/app/globals.css`: tokens de data-model.md «Token de diseño» en `:root` y `[data-theme='dark']`, bloque `@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) {…} }`, `@theme inline` con las clases de contracts/ui-components.md, `color-scheme`, base (`body` con `bg-bg text-ink font-body`, títulos `font-heading`), enlaces con `--link`, foco con `--focus`, esqueletos con tokens, `prefers-reduced-motion`, íconos luna/sol mostrados según `data-theme`
- [x] T011 Cambiar `src/app/layout.tsx`: `Plus_Jakarta_Sans` (700, 800) e `Inter` con `next/font/google` como variables `--font-heading` y `--font-body` (research R-003), `<html lang="es" suppressHydrationWarning>`, `<script dangerouslySetInnerHTML={{ __html: themeInitScript() }} />` en `<head>`, pie con tokens
- [x] T012 [P] Crear `src/components/ThemeToggle.tsx` (cliente): botón ≥ 44 px con íconos SVG luna/sol, `aria-label` «Activar modo oscuro» / «Activar modo claro» calculado tras montar, guarda en `localStorage` con `try/catch` (data-model.md Tema.guardado)
- [x] T013 Reescribir `src/components/ui.tsx` según contracts/ui-components.md: `buttonClass(variant)` y `Button` (primary, secondary, accent, ghost; `rounded-btn`, min-h-11), exportar `buttonClass`/`secondaryButtonClass` compatibles con los usos actuales, `Field`, `SelectField`, `TextArea`, `Card`, `Chip`, `Badge`, `Alert` (+ `warn`), `ProgressBar`, `PageTitle`, todo con tokens
- [x] T014 Rediseñar `src/components/Header.tsx`: superficie con borde inferior, logo (marca SVG + «EIS-UNSCH Cursos»), la misma navegación por rol, `ThemeToggle`, botones con tokens; sin desplazamiento horizontal a 360 px
- [x] T015 Ejecutar `pnpm --filter @eis/web test` y `typecheck`; T005 y T006 (lista inicial) en verde

**Checkpoint**: tema claro/oscuro funcional en el armazón; las pantallas aún con estilos viejos.

---

## Phase 3: User Story 1 - Sistema de diseño y modo claro/oscuro en todas las rutas (Priority: P1) 🎯 MVP

**Goal**: todas las rutas usan solo tokens y componentes compartidos y pasan axe en ambos modos.

**Independent Test**: suite e2e completa con `expectAccessible` en claro y oscuro + `tema.spec.ts`; la regla de tokens cubre todo `src/`.

### Pruebas primero

- [x] T016 [US1] Ampliar la lista de `tests/design-tokens.test.ts` a todo `src/app/**` y `src/components/**` (debe fallar con los archivos aún no migrados)

### Implementación (solo clases y uso de componentes; sin cambiar lógica, textos ni rutas)

- [x] T017 [P] [US1] Migrar `src/components/AuthForms.tsx`, `src/components/VerifyCodeForm.tsx` y las páginas `src/app/{ingresar,registro,recuperar,restablecer,verificar-correo}/page.tsx` a tarjetas centradas (`Card`), `Field`, `Button`, `Alert`
- [x] T018 [P] [US1] Migrar `src/components/Checkout.tsx` y `src/app/comprar/[slug]/page.tsx` (resumen del curso en `Card`, cupón, botones, avisos; el formulario de Culqi conserva su estilo)
- [x] T019 [P] [US1] Migrar `src/components/MyLists.tsx` y `src/app/{mis-cursos,mis-compras,mis-certificados}/page.tsx` (tarjetas, `ProgressBar` del avance de cada curso, `Badge` de estado, tablas con `surface-2`)
- [x] T020 [P] [US1] Migrar `src/components/TeacherPages.tsx` y `src/app/docente/**/page.tsx` (formularios con `Field`/`SelectField`/`TextArea`, tablas, `Badge` de estado)
- [x] T021 [P] [US1] Migrar `src/components/DirectorPages.tsx` y `src/app/direccion/**/page.tsx`
- [x] T022 [P] [US1] Migrar `src/components/{ErrorState,Pagination,RequireAuth,RequireRole,SessionNotice}.tsx`, `src/app/{error,not-found}.tsx`, `src/app/verificar/page.tsx` y `src/app/verificar/[codigo]/page.tsx`
- [x] T023 [P] [US1] Migrar a tokens (sin rediseño aún) `src/components/{CourseCard,Filters,Learn,AssistantPanel}.tsx`, `src/app/page.tsx`, `src/app/cursos/page.tsx` y `src/app/cursos/[slug]/page.tsx`, para que la regla de tokens y axe pasen en todo `src/`
- [x] T024 [US1] Compilar y ejecutar la e2e completa (`pnpm --filter @eis/web e2e`): flujos existentes, `tema.spec.ts` y axe en ambos modos en verde; corregir contrastes en tokens (nunca por pantalla) si axe reporta algo
- [x] T025 [US1] Commit `feat(web): add design system tokens, fonts and dark mode to all pages`

**Checkpoint**: MVP — toda la web con el sistema de diseño y modo oscuro accesible.

---

## Phase 4: User Story 2 - Catálogo vibrante (Priority: P2)

**Goal**: portada con hero, puntos animados, buscador grande, chips y tarjetas por categoría; `/cursos` con banda y chips.

**Independent Test**: `e2e/rediseno.spec.ts` (catálogo) + `e2e/catalogo.spec.ts` en verde.

### Pruebas primero

- [x] T026 [P] [US2] Prueba unitaria `tests/category-style.test.ts`: `categoryStyle` según data-model.md «Estilo de categoría» (Estilo de categoría.tone, Estilo de categoría.icon): programacion→coral/code, bases-de-datos→green/database, ingenieria-de-software→amber/blueprint, desconocida estable entre llamadas y dentro de los cuatro tonos (debe fallar)
- [x] T027 [P] [US2] Prueba unitaria `tests/dots.test.ts`: `dotCount` proporcional al área con tope 90 y mínimo razonable; `stepDots` mantiene los puntos dentro del área (rebote) y es determinista con el mismo `dt` (debe fallar)
- [x] T028 [P] [US2] Prueba e2e `e2e/rediseno.spec.ts` (catálogo): el buscador del hero envía a `/cursos?q=SQL`; el chip «Bases de datos» filtra y tiene `aria-current`; en `/cursos` el chip conserva `q`; cada tarjeta muestra categoría, título, docente, duración, valoración, precio y «Ver curso», y el teclado se detiene una sola vez por tarjeta; el canvas es `aria-hidden` con `data-animando="true"`, pasa a `false` con `emulateMedia({ reducedMotion: 'reduce' })` y al ocultar la pestaña; también pasa a `false` cuando el hero sale de la vista al desplazarse hacia abajo y vuelve a `true` al regresar (hueco del analyze, IntersectionObserver); sin desplazamiento horizontal a 360 px (debe fallar)

### Implementación

- [x] T029 [P] [US2] Crear `src/lib/category-style.ts` (data-model.md Estilo de categoría.tone, Estilo de categoría.icon) y `src/components/CategoryIcon.tsx` (SVG en línea `aria-hidden`)
- [x] T030 [P] [US2] Crear `src/lib/dots.ts` (`dotCount`, `stepDots`) y `src/components/DotField.tsx` (canvas 30 fps, DPR ≤ 1,5, pausa por `visibilitychange`, `IntersectionObserver` y `prefers-reduced-motion`, `data-animando`) según research R-007
- [x] T031 [P] [US2] Crear `src/components/CategoryChips.tsx` (lista de `Chip` con «Todas», `aria-current` en el seleccionado, `hrefFor(slug)`)
- [x] T032 [US2] Rediseñar `src/components/CourseCard.tsx`: bloque superior `bg-cat-*` con `CategoryIcon`, nombre de categoría, título como enlace estirado, docente, duración, valoración con estrella ámbar, precio, «Ver curso» visual `aria-hidden` (research R-008); esqueleto acorde
- [x] T033 [US2] Rediseñar `src/app/page.tsx`: hero `bg-primary` con círculos coral y ámbar decorativos, `DotField`, título, buscador grande (form GET a `/cursos`, etiqueta visible o `aria-label` «Buscar cursos»), enlace «Explorar los cursos» (lo usa la e2e), chips de categoría, «Cursos recientes»
- [x] T034 [US2] Rediseñar `src/app/cursos/page.tsx` (banda de título en primario sin animación, `CategoryChips` que conservan `q`) y `src/components/Filters.tsx` (en `Card`, `SelectField`)
- [x] T035 [US2] Rediseñar el detalle `src/app/cursos/[slug]/page.tsx` (cabecera con color de categoría, temario en `Card`, reseñas, llamada a comprar/inscribirse con `Button`)
- [x] T036 [US2] Ejecutar `test`, compilar y `e2e` de catálogo y rediseño; commit `feat(web): redesign catalog with hero, animated dots, category chips and cards`

**Checkpoint**: catálogo rediseñado e independiente del resto.

---

## Phase 5: User Story 3 - Clase con asistente a la derecha (Priority: P2)

**Goal**: video a la izquierda, asistente a la derecha, temario debajo, barra verde, burbujas, chip coral de cita y aviso ámbar.

**Independent Test**: `e2e/flujos.spec.ts` (flujo 4 y hoja inferior) + bloque de clase de `e2e/rediseno.spec.ts`.

### Pruebas primero

- [x] T037 [P] [US3] Prueba unitaria en `tests/student-lib.test.ts`: `isNotCoveredAnswer` reconoce el texto fijo del servicio y la versión corta del gateway simulado («Ese tema no se trató en esta clase.»), con comillas o espacios alrededor, y rechaza respuestas normales que solo mencionan la frase en medio (research R-010) (debe fallar)
- [x] T038 [P] [US3] Ampliar `e2e/rediseno.spec.ts` (clase): en escritorio el asistente queda a la derecha del video (cajas delimitadoras) y el temario debajo; `role="progressbar"` con `aria-valuenow` del avance; la cita se muestra como botón «Ir al minuto mm:ss del video» (nombre actual) con texto «▶ mm:ss» y mueve el video; la respuesta «no se trató» aparece como aviso de advertencia; en 360 px el asistente sigue como hoja inferior (el gateway simulado `e2e/fake-gateway.mjs` ya responde «Ese tema no se trató en esta clase.» a preguntas sin pasaje) (debe fallar)

### Implementación

- [x] T039 [US3] Añadir `isNotCoveredAnswer` a `src/lib/citations.ts`
- [x] T040 [US3] Crear `CitationChip` (en `src/components/AssistantPanel.tsx` o archivo propio) con `bg-cite text-cite`, «▶ mm:ss», `aria-label` «Ir al minuto mm:ss del video»
- [x] T041 [US3] Rediseñar `src/components/AssistantPanel.tsx`: panel `Card` con encabezado, burbuja del alumno `bg-primary text-on-primary` alineada a la derecha, respuesta en `surface-2`, «no se trató» como `Alert kind="warn"`, errores como `Alert kind="error"`, formulario con `TextArea` y `Button`; misma lógica, textos y hoja inferior en móvil
- [x] T042 [US3] Rediseñar `src/components/Learn.tsx`: encabezado con miga, título y `ProgressBar` verde («N % del curso completado»), grid `lg:grid-cols-[minmax(0,1fr)_24rem]` con video (fondo negro, `rounded-card`) y temario debajo a la izquierda y el asistente a la derecha (fijo con `sticky` en escritorio)
- [x] T043 [US3] Ejecutar `test`, compilar y `e2e` (flujos + rediseño); commit `feat(web): redesign lesson page and assistant panel`

**Checkpoint**: clase rediseñada; la suite e2e sigue en verde.

---

## Phase 6: User Story 4 - Precios de demostración desde S/ 10 con Culqi (Priority: P3)

**Goal**: cursos de pago de la demo a S/ 10, 19, 29, 39, 49 y compra real en Culqi (integración).

**Independent Test**: catálogo local con los nuevos precios y compra del curso de S/ 10 en «Mis compras».

- [x] T044 [US4] Actualizar `.local-evidencias/seed-demo.mjs` con los precios 1000, 1900, 2900, 3900, 4900 (en orden del precio actual: UML 79→10, Redes 89→19, SQL 99→29, Seguridad 129→39, Aprendizaje automático 149→49); el curso gratuito no cambia
- [x] T045 [US4] Crear y ejecutar `.local-evidencias/precios-demo.mjs`: como docente edita `priceCents` de cada curso publicado por la API del catálogo y, si el cambio queda pendiente, lo aprueba como Dirección; verifica los precios en `GET /api/catalog/courses`
- [x] T046 [US4] Comprar el curso de S/ 10 con la estudiante de demostración y una tarjeta de prueba aprobada en el checkout de Culqi (modo integración) con `.local-evidencias/culqi-10.mjs` (reutiliza el flujo de evidencias de la spec 011); comprobar «Mis compras» (S/ 10,00) y «Mis cursos»; guardar capturas en `.local-evidencias/ui/culqi-10/`. Las llaves nunca se imprimen

**Checkpoint**: precios y pago verificados (sin commit: datos locales).

---

## Phase 7: User Story 5 - Evidencias después (Priority: P3)

- [x] T047 [US5] Reconstruir solo la imagen `web` de la pila local (`.local-evidencias/dc.sh up -d --build web`) y ejecutar `FASE=despues node .local-evidencias/cap-ui.mjs`; comprobar que los nombres coinciden con `ui/antes/`
- [x] T048 [US5] Crear `.local-evidencias/cpu-puntos.mjs` y medir CPU del fondo animado (visible, pestaña oculta, movimiento reducido) con CDP `Performance.getMetrics`; anotar el resultado (meta SC-005)
  - Resultado (2026-12-09, Chromium headless 1366×820, 5 repeticiones de 10 s): **animando 5,3 %** de un núcleo
    (antes de optimizar: 14,1 %); movimiento reducido 0,02 %; hero fuera de pantalla 0,02 % (antes: 10,2 %).
    Cambios: líneas agrupadas en 4 trazos por cuadro (`linkBuckets`), color leído una vez por tamaño, 15 fps con
    `setTimeout` en vez de rAF a 60 Hz, palabra rotativa pausada fuera de pantalla y entrada marfil→dorado sin
    degradado animado ni `filter: blur`. Datos en `.local-evidencias/ui/cpu-puntos.json`.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [x] T049 [P] Crear `docs/adr/ADR-023-sistema-de-diseno-y-modo-oscuro.md` (tokens, tema sin parpadeo, axe en ambos modos, ajustes de contraste)
- [x] T050 [P] Actualizar `apps/web/README.md` con el sistema de diseño (tokens, componentes, cómo añadir una pantalla sin colores fijos)
- [x] T051 Ejecutar `pnpm --filter @eis/web lint`, `typecheck`, `test` y la e2e completa (una compilación a la vez); `pnpm format` sobre los archivos tocados
- [x] T052 Commit `docs(web): add design system ADR-023 and README` (incluye roadmap y la spec); sin push

---

## Dependencies & Execution Order

- **Setup (Fase 1)**: T004 (capturas «antes») va antes de cualquier cambio de interfaz.
- **Foundational (Fase 2)**: depende de la Fase 1; bloquea todas las historias.
- **US1 (Fase 3)**: depende de la Fase 2. Es el MVP.
- **US2 (Fase 4) y US3 (Fase 5)**: dependen de US1 (tokens ya aplicados en esas pantallas); son independientes entre sí.
- **US4 (Fase 6)**: independiente de la interfaz; puede hacerse en cualquier momento tras la Fase 1 (las capturas «antes» muestran los precios viejos).
- **US5 después (Fase 7)**: al final de US1–US3.
- **Polish (Fase 8)**: al final.

### Within Each Phase

Pruebas primero (fallan) → funciones puras de `src/lib` → componentes → páginas → e2e → commit.

## Parallel Example: User Story 1

```text
T017 Auth y cuenta     T018 Comprar          T019 Mis listas
T020 Docente           T021 Dirección        T022 Error/verificación
```

## Parallel Example: User Story 2

```text
T026 tests category-style   T027 tests dots   T028 e2e catálogo
T029 category-style+icono   T030 dots+DotField   T031 CategoryChips
```

## Implementation Strategy

1. Fase 1 (capturas «antes») → Fase 2 (base) → Fase 3 (US1): **MVP** con toda la web en el nuevo
   estilo y modo oscuro accesible. Commit.
2. US2 (catálogo) → commit. US3 (clase) → commit.
3. US4 (precios + Culqi) con la pila local.
4. US5 (capturas «después», CPU) y pulido → commit de documentación. Sin push.

## Enmienda 1: estilo premium (dorado, marrón, negro y blanco)

- [x] T053 Enmienda en spec.md (E-001…E-006) y data-model.md
- [x] T054 Pruebas primero: tokens nuevos, oscuro por defecto, `categoryPhoto`, hero (palabra que cambia, foto) en tests/ y e2e/
- [x] T055 Tokens oscuro por defecto y claro opcional en apps/web/src/app/globals.css; `resolveTheme` sin preferencia del sistema en apps/web/src/lib/theme.ts
- [x] T056 Cormorant Garamond para títulos y etiquetas espaciadas en apps/web/src/app/layout.tsx y globals.css
- [x] T057 Hero con la foto del letrero, palabra dorada que cambia (apps/web/src/components/RotatingWord.tsx) y partículas doradas en apps/web/src/app/page.tsx
- [x] T058 Tarjetas y detalle con foto real por categoría en lugar de íconos (CourseCard.tsx, cursos/[slug]/page.tsx, CategoryChips.tsx)
- [x] T059 Fotos de Pexels por categoría en WebP ≤ 150 KB en apps/web/public/img/categorias/ con créditos en apps/web/public/CREDITS.md; contraste verificado sobre cada foto

> Notas de US4 (2026-12-09): la compra de S/ 10 la hizo María Elena Gutiérrez (cuenta de demostración),
> porque la estudiante principal ya tenía el curso de UML. Al aplicar los precios se autorizó por error
> la revisión inicial de «Estructuras de datos con Java»; se devolvió a «en revisión» con SQL en una
> transacción (curso `in_review`, solicitud `pending`, registro en `audit_log` y entrada de caché en
> `outbox`), y `precios-demo.mjs` ahora solo autoriza los cambios de los cursos que modifica.

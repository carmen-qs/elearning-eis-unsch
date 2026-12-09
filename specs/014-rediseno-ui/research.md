# Research: Rediseño de la interfaz web (014)

## R-001 Tokens con variables CSS + `@theme inline` de Tailwind 4

- **Decision**: los tokens semánticos viven como variables CSS en `:root` (claro) y en
  `[data-theme='dark']` (oscuro), dentro de `apps/web/src/app/globals.css`. Se registran en Tailwind 4
  con `@theme inline` (`--color-surface: var(--surface)`, etc.), así las clases `bg-surface`,
  `text-ink`, `border-line` cambian solas con el tema. Sin JavaScript, un bloque
  `@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) { … } }` aplica el oscuro.
- **Rationale**: un solo lugar define cada color (FR-001); las pantallas no necesitan variantes
  `dark:` (menos código y menos olvidos); funciona sin JS.
- **Alternatives considered**: variantes `dark:` por clase en cada componente (duplica cada color y
  es fácil dejar huecos); CSS-in-JS o librería de temas (`next-themes`) — dependencia innecesaria
  para un script de 10 líneas (constitución X).

## R-002 Tema sin parpadeo

- **Decision**: script en línea en `<head>` (renderizado por `layout.tsx`) que lee
  `localStorage['eis-tema']` y, si no hay, `matchMedia('(prefers-color-scheme: dark)')`, y fija
  `document.documentElement.dataset.theme` antes del primer pintado; `<html suppressHydrationWarning>`.
  También fija `color-scheme` para que los controles nativos (selects, barras de desplazamiento)
  sigan el tema. La lógica de decisión es una función pura `resolveTheme(guardado, prefiereOscuro)`
  probada con Vitest; el script en línea se genera a partir de ella (misma fuente).
  El botón (`ThemeToggle`, cliente) cambia `data-theme`, guarda con `try/catch` y muestra luna o sol
  según el atributo vía CSS (sin desajuste de hidratación). Nombre accesible: «Activar modo oscuro» /
  «Activar modo claro».
- **Rationale**: es la técnica estándar sin dependencias; el script corre de forma síncrona durante
  el análisis del HTML.
- **Alternatives considered**: cookie + render en servidor (obliga a renderizado dinámico en todas
  las rutas y rompe la caché del catálogo); `next-themes` (dependencia extra para lo mismo).

## R-003 Fuentes con `next/font/google`

- **Decision**: `Plus_Jakarta_Sans` (700, 800) e `Inter` (variable) con `display: 'swap'` y
  `variable: '--font-heading' | '--font-body'`. Next las descarga al compilar y las sirve desde el
  propio dominio (FR-004, sin terceros en tiempo de ejecución).
- **Rationale**: pedido por la estudiante; autoalojado y con `size-adjust` automático (poco salto
  de diseño).
- **Alternatives considered**: `@fontsource` (dependencias npm extra); fuentes del sistema (no
  cumple el pedido).
- **Nota**: la compilación (local, Docker y CI) necesita red para descargar las fuentes, como ya la
  necesita para `pnpm install`.

## R-004 Contraste de la paleta (WCAG 2.1 AA)

Cálculo de razón de contraste con la fórmula de WCAG (guion en el scratchpad de la sesión):

| Par (texto / fondo)                             | Razón    | AA texto normal (4,5) |
| ----------------------------------------------- | -------- | --------------------- |
| Texto #17142B / fondo #F6F5FC                   | 16,55    | ✅                    |
| Secundario #5E5878 / fondo #F6F5FC              | 6,17     | ✅                    |
| Blanco / primario #5B3DF5                       | 6,12     | ✅                    |
| Enlace #4B2FE0 / superficie                     | 7,55     | ✅                    |
| #2A0D04 / coral #FF6B4A                         | 6,44     | ✅                    |
| Bases de datos #0B7352 / #DDF5EC                | 5,11     | ✅                    |
| Arquitectura #8A5300 / #FFF0D1                  | 5,62     | ✅                    |
| **Programación #C23A18 / #FFE3D9**              | **4,41** | ❌ (por poco)         |
| **Verde #0E8A62 / superficie #FFFFFF**          | **4,35** | ❌ como texto         |
| Oscuro: texto #F2F0FF / #0F0D1C                 | 17,07    | ✅                    |
| Oscuro: secundario #B8B2D4 / superficie #1C1934 | 8,37     | ✅                    |
| Oscuro: #120B33 / primario #8B78FF              | 5,55     | ✅                    |
| Oscuro: enlace #B9ADFF / superficie             | 8,47     | ✅                    |
| Oscuro: cita #FFA48C / #3D2018                  | 7,71     | ✅                    |
| Oscuro: aviso #FFD98A / #2E2410                 | 11,30    | ✅                    |

- **Decision** (requiere visto bueno de la estudiante, ver plan § Ajustes a la paleta):
  1. Texto de Programación: **#B23414** (5,08) en lugar de #C23A18; el fondo #FFE3D9 no cambia.
  2. El verde #0E8A62 se usa como **relleno** (barra de progreso, puntos; contraste no textual
     4,35 ≥ 3) y para texto de éxito se usa **#0B7352** (5,85 sobre blanco), el mismo verde oscuro de
     la categoría Bases de datos.
  3. El borde #ECE9F7 (1,2:1) es decorativo (tarjetas). Los **campos de formulario** usan un borde
     propio `--field-border` #8A84A8 (3,53, cumple 1.4.11 contraste no textual); en oscuro #7A7399 (3,83).
- **Rationale**: axe (y WCAG) fallarían con los valores originales en textos pequeños; los cambios
  son casi imperceptibles a la vista.

## R-005 Valores del modo oscuro no dados (DA-005)

- **Decision** (todos verificados ≥ 4,5 para texto):
  - Categoría coral: fondo #3D2018 / texto #FFA48C (mismo que el chip de cita).
  - Categoría ámbar: #2E2410 / #FFD98A (mismo que el aviso).
  - Categoría verde: #0F2E24 / #7FE0BC.
  - Categoría violeta (cuarto tono): claro #ECE8FF / #4B2FE0; oscuro #262052 / #B9ADFF.
  - Éxito (texto): #4FD1A5; relleno verde: #2FB386.
  - Error: claro #B91C1C sobre #FDECEC; oscuro #FF9B9B sobre #3A1418.
  - Información: claro #4B2FE0 sobre #EEEBFF; oscuro #B9ADFF sobre #241F45.
  - Coral y ámbar como relleno decorativo: iguales en ambos modos.
  - Foco: anillo de 3 px en `--focus` (claro #5B3DF5, oscuro #B9ADFF) con separación de 2 px.
- **Rationale**: misma familia de color, baja luminosidad de fondo y texto claro; la prueba axe en
  modo oscuro confirma.

## R-006 Prueba de accesibilidad en ambos modos

- **Decision**: el ayudante existente `expectAccessible(page)` (usado en 30 puntos de la suite e2e)
  pasa a analizar la página **en claro y en oscuro**: corre axe, cambia `data-theme` a `dark`, espera
  un cuadro y vuelve a correr axe, y restaura el tema. Así cada ruta que ya se verificaba queda
  cubierta en los dos modos sin escribir pruebas nuevas por ruta. Se añade `e2e/tema.spec.ts` para el
  botón, la persistencia y el primer pintado, y `e2e/rediseno.spec.ts` para hero, chips, tarjeta,
  clase (chip de cita, aviso ámbar, barra de progreso) y animación.
- **Alternatives considered**: duplicar cada prueba por tema con proyectos de Playwright (`colorScheme`)
  — duplica el tiempo de toda la suite (incluida la compilación de flujos) sin ganar cobertura.

## R-007 Fondo animado de puntos

- **Decision**: componente cliente `DotField` con un `<canvas aria-hidden>` detrás del contenido del
  hero. ~1 punto por cada 9 000 px² (tope 90), velocidad lenta, líneas tenues entre puntos cercanos
  (distancia < 110 px) en blanco con baja opacidad. Bucle con `requestAnimationFrame` limitado a
  30 fps; `devicePixelRatio` tope 1,5. Se detiene con `document.visibilityState === 'hidden'`, con
  `IntersectionObserver` cuando el hero sale de la vista y con `prefers-reduced-motion: reduce` (en
  ese caso dibuja un único cuadro estático). Expone `data-animando="true|false"` para las pruebas.
  La lógica (cantidad de puntos según área, paso de la simulación con rebote) es pura y se prueba con
  Vitest.
- **Medición de CPU**: guion local con Playwright + CDP (`Performance.getMetrics`, `TaskDuration`)
  durante 10 s con la portada visible, en pestaña oculta y con movimiento reducido. Meta ≈5 % de un
  núcleo (SC-005); se registra el resultado en `quickstart.md`/evidencias. En la e2e solo se verifica
  el comportamiento (`data-animando`), no la CPU (inestable en CI).
- **Alternatives considered**: CSS animado con muchos elementos (más caro de pintar), WebGL (excesivo),
  librerías de partículas (`tsparticles`, ~100 kB).

## R-008 Tarjeta de curso con un solo punto de parada

- **Decision**: el título es el único enlace; un pseudo-elemento lo estira sobre toda la tarjeta
  (patrón «stretched link»). «Ver curso» es un elemento visual (`aria-hidden`) con estilo de botón
  dentro de la misma tarjeta, por lo que tocarlo abre el detalle y el teclado solo se detiene una vez.
- **Alternatives considered**: segundo `<a>` «Ver curso» (enlace duplicado al mismo destino, ruido
  para lectores de pantalla y el doble de paradas de tabulador).

## R-009 Estilo por categoría

- **Decision**: función pura `categoryStyle(slug)` en `src/lib/category-style.ts` → `{ tone, icon }`.
  `programacion` → coral; `bases-de-datos` → verde; `arquitectura*`, `ingenieria-de-software` →
  ámbar; otras → uno de coral/verde/ámbar/violeta por un hash estable del slug. Íconos SVG en línea
  (código, base de datos, plano, red, chip, gráfica, escudo, cerebro, libro por defecto). Probado con
  Vitest (estable, conocido, desconocido).

## R-010 Reconocer «no se trató»

- **Decision**: `isNotCoveredAnswer(text)` en `src/lib/citations.ts`: tras quitar comillas y espacios
  alrededor (misma tolerancia que `isNotCovered` del servicio), la respuesta **empieza** por
  «Ese tema no se trató en esta clase». Así reconoce el texto completo del servicio y la versión corta
  del gateway simulado de la e2e. La web no importa código del servicio
  (son paquetes distintos), así que el texto se duplica con una prueba que lo fija.
- **Alternatives considered**: nuevo campo en el evento SSE `done` (cambia la API y el `openapi.yaml`
  del servicio: fuera de alcance, DA-002 de la spec).

## R-011 Precios de demostración y Culqi

- **Decision**: guion local `.local-evidencias/precios-demo.mjs` que, con las cuentas de demostración,
  edita el precio de cada curso de pago por la API del docente y lo aprueba como Dirección si el
  cambio queda pendiente (el mismo camino que la interfaz). Mapa: el más barato S/ 10 y luego 19, 29,
  39, 49 en el orden actual de precio. `seed-demo.mjs` se actualiza con los nuevos valores. Luego se
  compra el curso de S/ 10 con la tarjeta de prueba de Culqi en modo integración (la misma ruta de
  evidencia de la spec 011) y se comprueba «Mis compras».
- **Nota**: Culqi acepta montos desde S/ 3,00 en cargos con tarjeta; S/ 10 está dentro del rango.
  El precio mínimo del catálogo (validación del servicio) se revisa antes de editar.

## R-012 Capturas antes y después

- **Decision**: guion `.local-evidencias/cap-ui.mjs` (no versionado) que recorre todas las rutas con
  las cuentas de demostración en un único Chromium (sin paralelismo), a 1366×820 y a 360×740, y
  guarda `ui/<fase>/<pantalla>-<claro|oscuro>[-movil].png`. El modo oscuro se fuerza con
  `colorScheme: 'dark'` del contexto (y, en «después», también con la elección guardada). «Antes» se
  ejecuta contra la pila actual antes del primer cambio de interfaz.

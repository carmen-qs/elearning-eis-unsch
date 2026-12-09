# ADR-023: Sistema de diseño con tokens, oscuro por defecto sin parpadeo y animación del hero acotada en CPU

- **Estado**: aprobada
- **Fecha**: 2026-12-09
- **Spec**: [014-rediseno-ui](../../specs/014-rediseno-ui/spec.md) (incluye la enmienda 1: estilo dorado/negro)

## Contexto

La web (`apps/web`) usaba colores fijos de Tailwind repartidos por cada pantalla, solo modo claro y un estilo
azul genérico. La spec 014 pide un estilo nuevo en **todas** las rutas, con modo claro y oscuro, contraste
WCAG AA en ambos, sin cambiar funcionalidad ni rutas. La enmienda 1 cambió la paleta a negro, dorado, marrón y
blanco, con oscuro por defecto, títulos con serif, fotos reales por categoría y un hero animado.

## Decisión

- **Tokens CSS como única fuente de color**: `globals.css` define variables semánticas (`--bg`, `--surface`,
  `--ink`, `--muted`, `--primary`, `--link`, `--gold`, `--progress`, `--cite-*`, `--warn-*`, `--cat-*`) para
  `:root, [data-theme='dark']` (oscuro, también sin JS) y `[data-theme='light']`. Tailwind 4 las expone con
  `@theme inline` (`bg-surface`, `text-ink`, `rounded-card`, `font-heading`…). Las pantallas no usan colores
  fijos; las regiones siempre oscuras (hero, cabecera del detalle) anidan `data-theme="dark"`.
- **Componentes compartidos** en `src/components/ui.tsx` (`Button`, `Card`, `Chip`, `Badge`, `Alert`, `Field`,
  `ProgressBar`, `PageTitle`) con botones de al menos 44 px.
- **Tema sin parpadeo**: un script en línea en `<head>` (generado desde `resolveTheme.toString()`) aplica el
  tema guardado en `localStorage` (`eis-tema`) antes del primer pintado; sin elección guardada, oscuro. El botón
  sol/luna del encabezado solo cambia `data-theme` y la clave.
- **Accesibilidad verificada en ambos modos**: la e2e corre axe (WCAG 2.1 A/AA, incluido contraste) en claro y
  en oscuro, congelando `transition-colors` para medir el color final. El texto sobre fotos usa velos de color
  fijo (peor píxel medido: 5,04:1).
- **Fotos** de Pexels por categoría en WebP de 150 KB como máximo (`public/img/categorias/`), con créditos en
  `public/CREDITS.md`; si falta una, queda el fondo del tono de la categoría.
- **Hero animado con presupuesto de CPU (≈5 % de un núcleo)**: canvas de puntos a 15 fps programado con
  `setTimeout` (no rAF a 60 Hz), líneas agrupadas en 4 trazos por cuadro (`linkBuckets`), color leído una vez por
  tamaño; la palabra rotativa entra con opacidad, desplazamiento y color (sin degradado animado ni `filter`).
  Todo se detiene con movimiento reducido, pestaña oculta o hero fuera de pantalla.

## Consecuencias

- Una pantalla nueva solo necesita las clases de tokens y los componentes compartidos; un color nuevo se añade
  como token en ambos modos y lo valida axe.
- Medición local (Chromium sin interfaz, 1366×820): 14,1 % → 5,3 % de un núcleo animando; 0,02 % con
  movimiento reducido o fuera de pantalla (`.local-evidencias/cpu-puntos.mjs`).
- El script del tema es en línea: si se activa una CSP estricta habrá que añadirle hash o nonce.
- La animación es decorativa (`aria-hidden`); el texto accesible del hero no cambia.

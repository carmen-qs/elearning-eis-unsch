# Data Model: Rediseño de la interfaz web (014)

No hay datos persistentes nuevos en servicios ni bases de datos. Las «entidades» son del lado del
navegador: los tokens de diseño, el tema y el estilo de categoría.

## Token de diseño

Variable CSS semántica con un valor por modo. Fuente de verdad: `apps/web/src/app/globals.css`.
Los marcados con ★ vienen de la paleta de la estudiante; ◇ es un ajuste de contraste (R-004);
el resto se deriva (R-005).

| Token (variable CSS)           | Uso                                                 | Claro                     | Oscuro                |
| ------------------------------ | --------------------------------------------------- | ------------------------- | --------------------- |
| `--bg`                         | fondo de página                                     | ★ #F6F5FC                 | ★ #0F0D1C             |
| `--surface`                    | tarjetas, paneles, encabezado                       | ★ #FFFFFF                 | ★ #1C1934             |
| `--surface-2`                  | superficie hundida (filas, burbujas neutras, hover) | #F0EEFA                   | #252142               |
| `--line`                       | bordes decorativos                                  | ★ #ECE9F7                 | ★ #2E2A4A             |
| `--field-border`               | borde de campos y selectores                        | ◇ #8A84A8                 | ◇ #7A7399             |
| `--ink`                        | texto                                               | ★ #17142B                 | ★ #F2F0FF             |
| `--muted`                      | texto secundario                                    | ★ #5E5878                 | ★ #B8B2D4             |
| `--primary`                    | botones, burbuja del alumno, hero                   | ★ #5B3DF5                 | ★ #8B78FF             |
| `--on-primary`                 | texto sobre primario                                | ★ #FFFFFF                 | ★ #120B33             |
| `--primary-hover`              | hover del primario                                  | #4A2EE0                   | #9D8DFF               |
| `--link`                       | enlaces                                             | ★ #4B2FE0                 | ★ #B9ADFF             |
| `--coral`                      | acento (círculo del hero, botón acento)             | ★ #FF6B4A                 | ★ #FF6B4A             |
| `--on-coral`                   | texto sobre coral                                   | ★ #2A0D04                 | ★ #2A0D04             |
| `--amber`                      | acento (círculo del hero, estrellas)                | ★ #FFB547                 | ★ #FFB547             |
| `--green`                      | relleno de éxito (barra de progreso)                | ★ #0E8A62                 | #2FB386               |
| `--success`                    | texto de éxito                                      | ◇ #0B7352                 | #4FD1A5               |
| `--cite-bg` / `--cite-ink`     | chip de cita                                        | #FFE3D9 / ◇ #B23414       | ★ #3D2018 / ★ #FFA48C |
| `--warn-bg` / `--warn-ink`     | aviso «no se trató» y advertencias                  | #FFF0D1 / ★ #8A5300       | ★ #2E2410 / ★ #FFD98A |
| `--danger-bg` / `--danger-ink` | errores                                             | #FDECEC / #B91C1C         | #3A1418 / #FF9B9B     |
| `--ok-bg` / `--ok-ink`         | confirmaciones                                      | ★ #DDF5EC / ★ #0B7352     | #0F2E24 / #7FE0BC     |
| `--info-bg` / `--info-ink`     | información                                         | #EEEBFF / #4B2FE0         | #241F45 / #B9ADFF     |
| `--cat-coral-bg` / `-ink`      | categoría Programación                              | ★ #FFE3D9 / ◇ #B23414     | #3D2018 / #FFA48C     |
| `--cat-green-bg` / `-ink`      | categoría Bases de datos                            | ★ #DDF5EC / ★ #0B7352     | #0F2E24 / #7FE0BC     |
| `--cat-amber-bg` / `-ink`      | categoría Arquitectura / Ing. de software           | ★ #FFF0D1 / ★ #8A5300     | #2E2410 / #FFD98A     |
| `--cat-violet-bg` / `-ink`     | cuarto tono para otras categorías                   | #ECE8FF / #4B2FE0         | #262052 / #B9ADFF     |
| `--focus`                      | anillo de foco                                      | #5B3DF5                   | #B9ADFF               |
| `--radius-card`                | tarjetas                                            | 22px                      | 22px                  |
| `--radius-btn`                 | botones, campos                                     | 12px                      | 12px                  |
| `--font-heading`               | títulos                                             | Plus Jakarta Sans 700–800 | ídem                  |
| `--font-body`                  | texto                                               | Inter                     | ídem                  |

Reglas de validación: todo par texto/fondo listado cumple ≥ 4,5:1; bordes de campos y la barra de
progreso ≥ 3:1 frente a su fondo (verificado por axe en e2e y por la tabla de R-004).

## Tema

| Campo            | Valores                     | Notas                                                                                                                          |
| ---------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `guardado`       | `'light' \| 'dark' \| null` | `localStorage['eis-tema']`; `null` si no hay o el almacenamiento falla                                                         |
| `prefiereOscuro` | boolean                     | `matchMedia('(prefers-color-scheme: dark)')`                                                                                   |
| `efectivo`       | `'light' \| 'dark'`         | `resolveTheme(guardado, prefiereOscuro)` = `guardado ?? (prefiereOscuro ? 'dark' : 'light')`; se refleja en `html[data-theme]` |

Transición: pulsar el botón → `efectivo` se invierte, se guarda (si se puede) y se actualiza
`data-theme` y `color-scheme`.

## Estilo de categoría

`categoryStyle(slug) → { tone: 'coral' | 'green' | 'amber' | 'violet', icon: IconName }`

| slug                                              | tone     | icon      |
| ------------------------------------------------- | -------- | --------- |
| `programacion`                                    | coral    | code      |
| `bases-de-datos`                                  | green    | database  |
| contiene `arquitectura`, `ingenieria-de-software` | amber    | blueprint |
| `redes-y-comunicaciones`                          | por hash | network   |
| `sistemas-operativos`                             | por hash | chip      |
| `matematica-y-estadistica`                        | por hash | chart     |
| `seguridad-informatica`                           | por hash | shield    |
| `inteligencia-artificial`                         | por hash | spark     |
| otro                                              | por hash | book      |

«Por hash»: suma de códigos del slug módulo 4 sobre [coral, green, amber, violet]; estable entre
renderizados y entre servidor y cliente.

## Enmienda 1 (2026-12-09): paleta dorado, marrón, negro y blanco

Reemplaza los valores de color de la tabla «Token de diseño» (los nombres de token no cambian, salvo
los nuevos `--gold`, `--progress` y `--glow`). `:root` y `[data-theme='dark']` llevan el modo oscuro,
que es el valor por defecto (también sin JavaScript); `[data-theme='light']` lleva el claro.

| Token                        | Claro             | Oscuro            |
| ---------------------------- | ----------------- | ----------------- |
| `--bg`                       | #FAF7F2           | #0B0A08           |
| `--surface`                  | #FFFFFF           | #15120E           |
| `--line`                     | #E8E0D3           | #2E271D           |
| `--ink`                      | #14110D           | #F5EFE6           |
| `--muted`                    | #5C5246           | #B9AD9A           |
| `--primary` / `--on-primary` | #8A6516 / #FFFFFF | #D4A843 / #1A1207 |
| `--link`                     | #7A5512           | #E3C275           |
| `--gold`                     | #D4A843           | #D4A843           |
| `--progress`                 | #8A6516           | #D4A843           |
| `--cite-bg` / `--cite-ink`   | #F3E8DC / #6B4423 | #2A1D12 / #E0B48A |
| `--warn-bg` / `--warn-ink`   | #F7EDD3 / #7A5512 | #2A2210 / #E8C87A |

- **Tema.resolver**: elección guardada → esa; si no, `dark` (ya no se consulta `prefers-color-scheme`).
- **Estilo de categoría.tone**: `cafe | oro | grafito | bronce` (antes coral, green, amber, violet).
- **Estilo de categoría.photo**: `/img/categorias/<clave>.webp` (≤ 150 KB, créditos en `public/CREDITS.md`), con clave según el tipo de categoría
  (programacion, bases-de-datos, arquitectura, redes, sistemas, datos, seguridad, ia, general). Fotos
  libres de derechos y autoalojadas; si falta el archivo se ve el fondo del tono.
- **Hero**: foto `public/img/ing-sistemas.jpg` (letrero de la Escuela, recortado del afiche de la EPIS).

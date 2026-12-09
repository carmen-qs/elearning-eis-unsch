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

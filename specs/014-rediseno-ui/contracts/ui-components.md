# Contrato de UI: sistema de diseño compartido (014)

No cambia ninguna API HTTP (los `openapi.yaml` de los servicios quedan igual). Este contrato fija
la interfaz de los componentes compartidos de `apps/web/src/components/ui.tsx` (y vecinos) que usan
todas las pantallas, y las clases utilitarias que generan los tokens.

## Clases de Tailwind generadas por los tokens (`@theme inline`)

`bg-bg`, `bg-surface`, `bg-surface-2`, `border-line`, `border-field`, `text-ink`, `text-muted`,
`bg-primary`, `text-on-primary`, `text-link`, `bg-coral`, `text-on-coral`, `bg-amber`, `bg-green`,
`text-success`, `bg-cite`/`text-cite`, `bg-warn`/`text-warn`, `bg-danger`/`text-danger`,
`bg-ok`/`text-ok`, `bg-info`/`text-info`, `bg-cat-{coral,green,amber,violet}` /
`text-cat-{…}`, `rounded-card` (22 px), `rounded-btn` (12 px), `font-heading`, `font-body`.

Regla: en `src/app/**` y `src/components/**` no se usan colores de paleta de Tailwind
(`slate-*`, `blue-*`, `red-*`, …), `bg-white`, `text-white` ni hexadecimales; solo estos tokens.
Una prueba unitaria (`tests/design-tokens.test.ts`) recorre los fuentes y falla si aparece alguno
(excepción: `bg-black` del contenedor del video).

## Componentes

| Componente                         | Props                                                                             | Comportamiento                                                                 |
| ---------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `Button`                           | `variant?: 'primary' \| 'secondary' \| 'accent' \| 'ghost'` + props de `<button>` | alto mínimo 44 px, `rounded-btn`, foco visible; `disabled` atenuado            |
| `buttonClass(variant)`             | —                                                                                 | mismas clases para `<Link>` con aspecto de botón                               |
| `Field`, `SelectField`, `TextArea` | igual que hoy (`id`, `name`, `label`, `hint`, `error`)                            | borde `--field-border`, foco con anillo; API sin cambios                       |
| `Card`                             | `as?`, `className?`, `children`                                                   | superficie, `rounded-card`, borde `line`, sombra suave                         |
| `Chip`                             | `href`, `selected?`, `children`, `tone?`                                          | enlace en forma de píldora ≥ 44 px; `aria-current="true"` si `selected`        |
| `Badge`                            | `tone: 'ok' \| 'warn' \| 'danger' \| 'info' \| 'neutral'`                         | etiqueta de estado (aprobado, pendiente…)                                      |
| `Alert`                            | igual que hoy + `kind: 'warn'`                                                    | `role="alert"` para error, `status` para el resto; colores por token           |
| `ProgressBar`                      | `value` (0–100), `label`                                                          | `role="progressbar"` con `aria-valuenow`, relleno `--green`                    |
| `PageTitle`                        | igual que hoy                                                                     | `font-heading` 800                                                             |
| `ThemeToggle`                      | —                                                                                 | botón luna/sol; `aria-label` «Activar modo oscuro» / «Activar modo claro»      |
| `DotField`                         | `className?`                                                                      | canvas decorativo `aria-hidden`; `data-animando`                               |
| `CategoryChips`                    | `categories`, `selected?`, `hrefFor(slug)`                                        | lista de `Chip` con «Todas»                                                    |
| `CourseCard`                       | igual que hoy (`course`)                                                          | bloque de color de categoría + ícono, enlace estirado, «Ver curso» visual      |
| `CitationChip`                     | `label`, `seconds`, `onSeek`                                                      | botón coral «▶ mm:ss», `aria-label` «Ir al minuto mm:ss del video» (el de hoy) |

## Funciones puras (probadas con Vitest)

- `resolveTheme(guardado, prefiereOscuro): 'light' | 'dark'`
- `themeInitScript(): string` — script en línea generado desde `resolveTheme`
- `categoryStyle(slug): { tone, icon }`
- `isNotCoveredAnswer(text): boolean`
- `dotCount(width, height): number`, `stepDots(dots, dt, width, height): Dot[]`

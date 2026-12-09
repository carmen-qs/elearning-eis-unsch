export type Theme = 'light' | 'dark';

/** Clave de `localStorage` con la elección del visitante (data-model.md, Tema.guardado). */
export const THEME_KEY = 'eis-tema';

/** La elección guardada manda; sin ella (o si es inválida) se sigue al sistema operativo. */
export function resolveTheme(stored: string | null, prefersDark: boolean): Theme {
  if (stored === 'light' || stored === 'dark') return stored;
  return prefersDark ? 'dark' : 'light';
}

/** Aplica el tema al documento (atributo que leen los tokens y `color-scheme` de los controles nativos). */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset['theme'] = theme;
  document.documentElement.style.colorScheme = theme;
}

/**
 * Script en línea para el `<head>`: corre antes del primer pintado y evita el destello del tema contrario.
 * Se genera a partir de `resolveTheme` para que haya una sola regla.
 */
export function themeInitScript(): string {
  return `(function(){var s=null;try{s=localStorage.getItem(${JSON.stringify(THEME_KEY)})}catch(e){}var d=matchMedia('(prefers-color-scheme: dark)').matches;var t=(${resolveTheme.toString()})(s,d);var r=document.documentElement;r.dataset.theme=t;r.style.colorScheme=t})()`;
}

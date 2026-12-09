'use client';

import { useEffect, useState } from 'react';
import { THEME_KEY, applyTheme, resolveTheme, type Theme } from '@/lib/theme';

function currentTheme(): Theme {
  const attr = document.documentElement.dataset['theme'];
  if (attr === 'light' || attr === 'dark') return attr;
  return resolveTheme(null, matchMedia('(prefers-color-scheme: dark)').matches);
}

/** Botón luna/sol del encabezado. El ícono lo decide el CSS según `data-theme` (sin desajuste al hidratar). */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null);
  useEffect(() => setTheme(currentTheme()), []);

  function toggle() {
    const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // almacenamiento bloqueado: el tema vale durante esta visita
    }
    setTheme(next);
  }

  const label = theme === 'dark' ? 'Activar modo claro' : 'Activar modo oscuro';
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      title={label}
      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-btn border border-line bg-surface text-ink hover:border-primary hover:bg-primary-soft"
    >
      <svg
        className="icono-luna h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
      </svg>
      <svg
        className="icono-sol h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    </button>
  );
}

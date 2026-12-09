import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const css = readFileSync(join(ROOT, 'src/app/globals.css'), 'utf8');

/** Bloque de reglas de un selector exacto (sin anidar). */
function block(selector: string): string {
  const i = css.indexOf(`${selector} {`);
  if (i < 0) return '';
  return css.slice(i, css.indexOf('}', i));
}
// Enmienda E-002: `:root` es el modo oscuro (por defecto, también sin JavaScript); el claro es opcional.
const dark = block("[data-theme='dark']"); // declarado como `:root, [data-theme='dark']`
const light = block("[data-theme='light']");

// data-model.md «Token de diseño» (enmienda 1: dorado, marrón, negro y blanco). [claro, oscuro]
const TOKENS: Record<string, [string, string]> = {
  '--bg': ['#FAF7F2', '#0B0A08'],
  '--surface': ['#FFFFFF', '#15120E'],
  '--line': ['#E8E0D3', '#2E271D'],
  '--field-border': ['#8C8172', '#7D7263'],
  '--ink': ['#14110D', '#F5EFE6'],
  '--muted': ['#5C5246', '#B9AD9A'],
  '--primary': ['#8A6516', '#D4A843'],
  '--on-primary': ['#FFFFFF', '#1A1207'],
  '--link': ['#7A5512', '#E3C275'],
  '--gold': ['#D4A843', '#D4A843'],
  '--progress': ['#8A6516', '#D4A843'],
  '--success': ['#0B7352', '#4FD1A5'],
  '--cite-bg': ['#F3E8DC', '#2A1D12'],
  '--cite-ink': ['#6B4423', '#E0B48A'],
  '--warn-bg': ['#F7EDD3', '#2A2210'],
  '--warn-ink': ['#7A5512', '#E8C87A'],
  '--cat-cafe-bg': ['#F3E8DC', '#2A1D12'],
  '--cat-cafe-ink': ['#6B4423', '#E0B48A'],
  '--cat-oro-bg': ['#F7EDD3', '#2A2210'],
  '--cat-oro-ink': ['#7A5512', '#E8C87A'],
  '--cat-grafito-bg': ['#ECEAE6', '#24221F'],
  '--cat-grafito-ink': ['#3D3A35', '#D6D2CA'],
};

describe('tokens de diseño en globals.css', () => {
  for (const [name, [l, d]] of Object.entries(TOKENS)) {
    it(`${name}: ${l} en claro y ${d} en oscuro`, () => {
      expect(light.toUpperCase()).toContain(`${name.toUpperCase()}: ${l}`);
      expect(dark.toUpperCase()).toContain(`${name.toUpperCase()}: ${d}`);
    });
  }
  it('radios de tarjeta y botón', () => {
    expect(dark).toContain('--radius-card: 22px');
    expect(dark).toContain('--radius-btn: 12px');
  });
  it('sin JavaScript la web queda en oscuro (sin depender del sistema)', () => {
    expect(dark).toContain('color-scheme: dark');
    expect(css).toMatch(/:root,\s*\[data-theme='dark'\] \{/);
    expect(css).not.toContain('prefers-color-scheme');
  });
});

// Ninguna pantalla define colores propios: solo tokens (contracts/ui-components.md).
const FORBIDDEN =
  /\b(?:bg|text|border|ring|from|to|via|outline|divide|fill|stroke|decoration|placeholder)-(?:white\b|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b)|#[0-9a-fA-F]{3,8}\b|\[var\(--(?:brand|brand-soft|ok|danger)\)\]/g;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

describe('sin colores fijos en pantallas y componentes', () => {
  const all = [...files(join(ROOT, 'src/app')), ...files(join(ROOT, 'src/components'))];
  for (const file of all) {
    const rel = relative(ROOT, file);
    it(rel, () => {
      const src = readFileSync(file, 'utf8')
        // el contenedor del video es negro a propósito; las entidades HTML no son colores
        .replace(/\bbg-black\b/g, '')
        .replace(/&#\d+;/g, '');
      expect(src.match(FORBIDDEN) ?? []).toEqual([]);
    });
  }
});

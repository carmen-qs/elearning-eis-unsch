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
const light = block(':root');
const dark = block("[data-theme='dark']");

// data-model.md «Token de diseño»: ★ paleta de la estudiante, ◇ ajustes de contraste aprobados.
const TOKENS: Record<string, [string, string]> = {
  '--bg': ['#F6F5FC', '#0F0D1C'],
  '--surface': ['#FFFFFF', '#1C1934'],
  '--line': ['#ECE9F7', '#2E2A4A'],
  '--field-border': ['#8A84A8', '#7A7399'],
  '--ink': ['#17142B', '#F2F0FF'],
  '--muted': ['#5E5878', '#B8B2D4'],
  '--primary': ['#5B3DF5', '#8B78FF'],
  '--on-primary': ['#FFFFFF', '#120B33'],
  '--link': ['#4B2FE0', '#B9ADFF'],
  '--coral': ['#FF6B4A', '#FF6B4A'],
  '--on-coral': ['#2A0D04', '#2A0D04'],
  '--amber': ['#FFB547', '#FFB547'],
  '--green': ['#0E8A62', '#2FB386'],
  '--success': ['#0B7352', '#4FD1A5'],
  '--cite-bg': ['#FFE3D9', '#3D2018'],
  '--cite-ink': ['#B23414', '#FFA48C'],
  '--warn-bg': ['#FFF0D1', '#2E2410'],
  '--warn-ink': ['#8A5300', '#FFD98A'],
  '--cat-coral-bg': ['#FFE3D9', '#3D2018'],
  '--cat-coral-ink': ['#B23414', '#FFA48C'],
  '--cat-green-bg': ['#DDF5EC', '#0F2E24'],
  '--cat-green-ink': ['#0B7352', '#7FE0BC'],
  '--cat-amber-bg': ['#FFF0D1', '#2E2410'],
  '--cat-amber-ink': ['#8A5300', '#FFD98A'],
};

describe('tokens de diseño en globals.css', () => {
  for (const [name, [l, d]] of Object.entries(TOKENS)) {
    it(`${name}: ${l} en claro y ${d} en oscuro`, () => {
      expect(light.toUpperCase()).toContain(`${name.toUpperCase()}: ${l}`);
      expect(dark.toUpperCase()).toContain(`${name.toUpperCase()}: ${d}`);
    });
  }
  it('radios de tarjeta y botón', () => {
    expect(light).toContain('--radius-card: 22px');
    expect(light).toContain('--radius-btn: 12px');
  });
  it('el modo oscuro también se aplica sin JavaScript según el sistema', () => {
    expect(css).toMatch(
      /@media \(prefers-color-scheme: dark\)\s*{\s*:root:not\(\[data-theme='light'\]\)/,
    );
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

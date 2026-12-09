import { describe, expect, it } from 'vitest';
import { THEME_KEY, resolveTheme, themeInitScript } from '../src/lib/theme';

describe('resolveTheme (data-model.md Tema)', () => {
  it('la elección guardada manda sobre el sistema', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
  });
  it('sin elección sigue al sistema', () => {
    expect(resolveTheme(null, true)).toBe('dark');
    expect(resolveTheme(null, false)).toBe('light');
  });
  it('un valor guardado inválido se ignora', () => {
    expect(resolveTheme('rosa', true)).toBe('dark');
    expect(resolveTheme('', false)).toBe('light');
  });
});

describe('themeInitScript', () => {
  const script = themeInitScript();
  it('usa la clave eis-tema y protege el almacenamiento', () => {
    expect(THEME_KEY).toBe('eis-tema');
    expect(script).toContain(JSON.stringify(THEME_KEY));
    expect(script).toContain('try');
    expect(script).toContain('catch');
  });
  it('fija data-theme y color-scheme', () => {
    expect(script).toContain('dataset.theme');
    expect(script).toContain('colorScheme');
    expect(script).toContain('prefers-color-scheme: dark');
  });

  function run(stored: string | null, prefersDark: boolean, storageThrows = false) {
    const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
    const ctx = {
      document: { documentElement: root },
      localStorage: {
        getItem: (k: string) => {
          if (storageThrows) throw new Error('bloqueado');
          return k === THEME_KEY ? stored : null;
        },
      },
      matchMedia: (q: string) => ({ matches: prefersDark && q.includes('dark') }),
    };
    new Function('document', 'localStorage', 'matchMedia', script)(
      ctx.document,
      ctx.localStorage,
      ctx.matchMedia,
    );
    return root;
  }

  it('al ejecutarse aplica el tema resuelto', () => {
    expect(run('dark', false).dataset['theme']).toBe('dark');
    expect(run(null, true).dataset['theme']).toBe('dark');
    expect(run(null, false).dataset['theme']).toBe('light');
    expect(run('dark', false).style['colorScheme']).toBe('dark');
  });
  it('si el almacenamiento falla sigue al sistema sin romperse', () => {
    expect(run('light', true, true).dataset['theme']).toBe('dark');
  });
});

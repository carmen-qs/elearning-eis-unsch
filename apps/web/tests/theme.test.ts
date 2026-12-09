import { describe, expect, it } from 'vitest';
import { THEME_KEY, resolveTheme, themeInitScript } from '../src/lib/theme';

describe('resolveTheme (data-model.md Tema, enmienda E-002)', () => {
  it('la elección guardada manda', () => {
    expect(resolveTheme('dark')).toBe('dark');
    expect(resolveTheme('light')).toBe('light');
  });
  it('sin elección (o inválida) el modo es oscuro', () => {
    expect(resolveTheme(null)).toBe('dark');
    expect(resolveTheme('rosa')).toBe('dark');
    expect(resolveTheme('')).toBe('dark');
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
  });

  function run(stored: string | null, storageThrows = false) {
    const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
    const ctx = {
      document: { documentElement: root },
      localStorage: {
        getItem: (k: string) => {
          if (storageThrows) throw new Error('bloqueado');
          return k === THEME_KEY ? stored : null;
        },
      },
    };
    new Function('document', 'localStorage', script)(ctx.document, ctx.localStorage);
    return root;
  }

  it('al ejecutarse aplica el tema resuelto', () => {
    expect(run('light').dataset['theme']).toBe('light');
    expect(run(null).dataset['theme']).toBe('dark');
    expect(run('light').style['colorScheme']).toBe('light');
  });
  it('si el almacenamiento falla queda en oscuro sin romperse', () => {
    expect(run('light', true).dataset['theme']).toBe('dark');
  });
});

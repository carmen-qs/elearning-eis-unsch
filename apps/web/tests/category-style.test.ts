import { describe, expect, it } from 'vitest';
import { categoryPhoto, categoryStyle } from '../src/lib/category-style';

// data-model.md «Estilo de categoría» (tone, icon).
describe('categoryStyle', () => {
  it('categorías con color definido por la estudiante', () => {
    expect(categoryStyle('programacion')).toEqual({ tone: 'cafe', icon: 'code' });
    expect(categoryStyle('bases-de-datos')).toEqual({ tone: 'oro', icon: 'database' });
    expect(categoryStyle('ingenieria-de-software')).toEqual({ tone: 'grafito', icon: 'blueprint' });
    expect(categoryStyle('arquitectura-de-software')).toEqual({
      tone: 'grafito',
      icon: 'blueprint',
    });
  });
  it('íconos de las demás categorías del catálogo', () => {
    expect(categoryStyle('redes-y-comunicaciones').icon).toBe('network');
    expect(categoryStyle('sistemas-operativos').icon).toBe('chip');
    expect(categoryStyle('matematica-y-estadistica').icon).toBe('chart');
    expect(categoryStyle('seguridad-informatica').icon).toBe('shield');
    expect(categoryStyle('inteligencia-artificial').icon).toBe('spark');
    expect(categoryStyle('redes').icon).toBe('network');
  });
  it('una categoría desconocida recibe un tono estable y el ícono por defecto', () => {
    const a = categoryStyle('gestion-de-proyectos');
    expect(categoryStyle('gestion-de-proyectos')).toEqual(a);
    expect(['cafe', 'oro', 'grafito', 'bronce']).toContain(a.tone);
    expect(a.icon).toBe('book');
  });
  it('los tonos por hash se reparten entre los cuatro', () => {
    const tones = new Set(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((s) => categoryStyle(s).tone),
    );
    expect(tones.size).toBeGreaterThan(1);
  });
  it('cada categoría tiene una foto real (enmienda E-004)', () => {
    expect(categoryPhoto('programacion')).toBe('/img/categorias/programacion.webp');
    expect(categoryPhoto('bases-de-datos')).toBe('/img/categorias/bases-de-datos.webp');
    expect(categoryPhoto('redes-y-comunicaciones')).toBe('/img/categorias/redes.webp');
    expect(categoryPhoto('seguridad-informatica')).toBe('/img/categorias/seguridad.webp');
    expect(categoryPhoto('inteligencia-artificial')).toBe('/img/categorias/ia.webp');
    expect(categoryPhoto('gestion-de-proyectos')).toBe('/img/categorias/general.webp');
  });
});

import { describe, expect, it } from 'vitest';
import {
  canonicalQueryString,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parseCatalogQuery,
} from '../../../src/domain/catalog-query.js';

const ok = (raw: Record<string, unknown>) => {
  const r = parseCatalogQuery(raw);
  if (!r.ok) throw new Error(`se esperaba válido: ${JSON.stringify(r.issues)}`);
  return r.query;
};
const issues = (raw: Record<string, unknown>) => {
  const r = parseCatalogQuery(raw);
  if (r.ok) throw new Error('se esperaba inválido');
  return r.issues;
};

describe('parseCatalogQuery: valores por defecto', () => {
  it('sin parámetros: más recientes, página 1 de 12', () => {
    expect(ok({})).toEqual({ sort: 'newest', page: 1, pageSize: DEFAULT_PAGE_SIZE });
    expect(DEFAULT_PAGE_SIZE).toBe(12);
    expect(MAX_PAGE_SIZE).toBe(50);
  });

  it('con búsqueda el orden por defecto es relevancia', () => {
    expect(ok({ q: 'sql' }).sort).toBe('relevance');
  });

  it('un q vacío o solo espacios equivale a no buscar', () => {
    expect(ok({ q: '' }).q).toBeUndefined();
    expect(ok({ q: '   ' }).q).toBeUndefined();
    expect(ok({ q: '   ' }).sort).toBe('newest');
  });

  it('convierte las cadenas de la URL a números', () => {
    const q = ok({
      minPrice: '1000',
      maxPrice: '5000',
      minRating: '4.5',
      page: '2',
      pageSize: '24',
    });
    expect(q).toMatchObject({
      minPrice: 1000,
      maxPrice: 5000,
      minRating: 4.5,
      page: 2,
      pageSize: 24,
    });
  });
});

describe('parseCatalogQuery: validación con mensajes en español (FR-009)', () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['pageSize mayor que 50', { pageSize: '51' }, 'pageSize'],
    ['pageSize cero', { pageSize: '0' }, 'pageSize'],
    ['page cero', { page: '0' }, 'page'],
    ['page mayor que 200', { page: '201' }, 'page'],
    ['page no numérica', { page: 'abc' }, 'page'],
    ['page decimal', { page: '1.5' }, 'page'],
    ['minPrice negativo', { minPrice: '-1' }, 'minPrice'],
    ['minPrice decimal', { minPrice: '10.5' }, 'minPrice'],
    ['maxPrice no numérico', { maxPrice: 'barato' }, 'maxPrice'],
    ['minRating menor que 1', { minRating: '0.5' }, 'minRating'],
    ['minRating mayor que 5', { minRating: '6' }, 'minRating'],
    ['minRating no numérico', { minRating: 'alto' }, 'minRating'],
    ['modalidad desconocida', { modality: 'gratis' }, 'modality'],
    ['orden desconocido', { sort: 'popular' }, 'sort'],
    ['categoría con formato inválido', { category: 'Bases De Datos!' }, 'category'],
    ['q de más de 100 caracteres', { q: 'x'.repeat(101) }, 'q'],
  ];
  it.each(cases)('%s', (_name, raw, field) => {
    const found = issues(raw);
    expect(found.map((i) => i.field)).toContain(field);
    for (const i of found) {
      expect(i.message).toMatch(/[a-záéíóúñ]/i);
      expect(i.message).not.toMatch(/Invalid|expected|received|must be/i);
    }
  });

  it('minPrice mayor que maxPrice se rechaza con un mensaje claro', () => {
    const found = issues({ minPrice: '5000', maxPrice: '1000' });
    expect(found).toEqual([
      expect.objectContaining({ field: 'minPrice', message: expect.stringMatching(/mayor/i) }),
    ]);
  });

  it('el orden por relevancia solo existe con búsqueda de texto', () => {
    expect(issues({ sort: 'relevance' })[0]).toMatchObject({ field: 'sort' });
    expect(ok({ sort: 'relevance', q: 'sql' }).sort).toBe('relevance');
  });

  it('rechaza parámetros desconocidos (evita multiplicar entradas de caché)', () => {
    expect(issues({ foo: 'bar' })).toEqual([
      expect.objectContaining({ field: 'foo', message: expect.stringMatching(/no reconocido/i) }),
    ]);
  });

  it('rechaza un parámetro repetido (arreglo)', () => {
    expect(issues({ category: ['a', 'b'] })[0]).toMatchObject({ field: 'category' });
  });

  it('acumula varios errores', () => {
    expect(issues({ page: '0', pageSize: '99', minRating: '9' })).toHaveLength(3);
  });

  it('acepta los límites exactos', () => {
    expect(
      ok({ page: '200', pageSize: '50', minRating: '5', minPrice: '0', q: 'x'.repeat(100) }),
    ).toBeTruthy();
  });

  it('el texto con caracteres especiales es solo texto, nunca un error', () => {
    for (const q of ["'; DROP TABLE x; --", 'a & b', '"sin cerrar', ':*', '\\', '(', '!x', '|']) {
      expect(ok({ q }).q).toBe(q.trim());
    }
  });
});

describe('canonicalQueryString (clave de caché)', () => {
  const canon = (raw: Record<string, unknown>) => canonicalQueryString(ok(raw));

  it('no depende del orden de los parámetros', () => {
    expect(canon({ q: 'sql', category: 'datos', page: '2' })).toBe(
      canon({ page: '2', category: 'datos', q: 'sql' }),
    );
  });

  it('omite los valores por defecto', () => {
    expect(canon({})).toBe('');
    expect(canon({ page: '1', pageSize: '12', sort: 'newest' })).toBe('');
    expect(canon({ q: 'sql', sort: 'relevance' })).toBe(canon({ q: 'sql' }));
  });

  it('con búsqueda, un orden distinto del de relevancia sí cuenta', () => {
    expect(canon({ q: 'sql', sort: 'newest' })).not.toBe(canon({ q: 'sql' }));
  });

  it('el texto no distingue mayúsculas ni espacios de más', () => {
    expect(canon({ q: '  SQL   Básico ' })).toBe(canon({ q: 'sql básico' }));
  });

  it('parámetros distintos dan claves distintas', () => {
    const keys = new Set([
      canon({ q: 'a' }),
      canon({ q: 'b' }),
      canon({ category: 'a' }),
      canon({ minPrice: '1' }),
      canon({ maxPrice: '1' }),
      canon({ modality: 'paid' }),
      canon({ minRating: '4' }),
      canon({ page: '2' }),
      canon({ pageSize: '24' }),
      canon({ sort: 'rating' }),
    ]);
    expect(keys.size).toBe(10);
  });

  it('es estable y legible (ordenada alfabéticamente)', () => {
    expect(canon({ q: 'sql', category: 'datos', page: '3' })).toBe('category=datos&page=3&q=sql');
  });
});

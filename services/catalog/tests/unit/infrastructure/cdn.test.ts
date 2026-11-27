import { describe, expect, it, vi } from 'vitest';
import { buildPurgePlan } from '../../../src/infrastructure/cdn/purge-plan.js';
import { LogCdnPurger, NoopCdnPurger } from '../../../src/infrastructure/cdn/purgers.js';

const BASE = 'https://eis.unsch.edu.pe';
const P = '/api/catalog';

describe('buildPurgePlan (modo url)', () => {
  const plan = buildPurgePlan({
    mode: 'url',
    publicBaseUrl: BASE,
    payload: { list: true, slugs: ['sql-basico-a1b2c3'], categorySlug: 'bases-de-datos' },
  });
  const urls = plan.urlBatches.flat();

  it('purga el detalle, la primera página de reseñas y el listado conocido', () => {
    expect(urls).toEqual(
      expect.arrayContaining([
        `${BASE}${P}/courses/sql-basico-a1b2c3`,
        `${BASE}${P}/courses/sql-basico-a1b2c3/reviews`,
        `${BASE}${P}/courses`,
        `${BASE}${P}/courses?page=2`,
        `${BASE}${P}/courses?page=3`,
        `${BASE}${P}/courses?category=bases-de-datos`,
      ]),
    );
  });

  it('no emite etiquetas y no repite URLs', () => {
    expect(plan.tags).toEqual([]);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('sin list ni categoría solo purga lo del curso', () => {
    const p = buildPurgePlan({ mode: 'url', publicBaseUrl: BASE, payload: { slugs: ['x-1'] } });
    expect(p.urlBatches.flat()).toEqual([
      `${BASE}${P}/courses/x-1`,
      `${BASE}${P}/courses/x-1/reviews`,
    ]);
  });

  it('un cambio de categorías purga /categories', () => {
    const p = buildPurgePlan({ mode: 'url', publicBaseUrl: BASE, payload: { categories: true } });
    expect(p.urlBatches.flat()).toContain(`${BASE}${P}/categories`);
  });

  it('agrupa en lotes de 30 URLs como máximo y tolera una barra final en la base', () => {
    const slugs = Array.from({ length: 40 }, (_, i) => `curso-${i}`);
    const p = buildPurgePlan({
      mode: 'url',
      publicBaseUrl: `${BASE}/`,
      payload: { slugs, list: true },
    });
    expect(p.urlBatches.length).toBeGreaterThan(1);
    for (const batch of p.urlBatches) expect(batch.length).toBeLessThanOrEqual(30);
    expect(p.urlBatches.flat()).toContain(`${BASE}${P}/courses/curso-39`);
  });

  it('codifica los slugs para que no rompan la URL', () => {
    const p = buildPurgePlan({ mode: 'url', publicBaseUrl: BASE, payload: { slugs: ['a b/c'] } });
    expect(p.urlBatches.flat()[0]).toBe(`${BASE}${P}/courses/a%20b%2Fc`);
  });
});

describe('buildPurgePlan (modo tag)', () => {
  it('produce catalog-list y course-<slug> sin URLs', () => {
    const p = buildPurgePlan({
      mode: 'tag',
      publicBaseUrl: BASE,
      payload: { list: true, slugs: ['sql-1', 'sql-2'], categorySlug: 'datos' },
    });
    expect(p.urlBatches).toEqual([]);
    expect(p.tags).toEqual(['catalog-list', 'course-sql-1', 'course-sql-2']);
  });

  it('un cambio de categorías purga catalog-list', () => {
    const p = buildPurgePlan({ mode: 'tag', publicBaseUrl: BASE, payload: { categories: true } });
    expect(p.tags).toEqual(['catalog-list']);
  });
});

describe('purgadores', () => {
  it('NoopCdnPurger no hace nada', async () => {
    await expect(
      new NoopCdnPurger().purge({ urls: ['http://x'], tags: ['t'] }),
    ).resolves.toBeUndefined();
  });

  it('LogCdnPurger registra lo que purgaría sin llamar a ninguna red', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    await new LogCdnPurger(logger).purge({ urls: ['http://x/a'], tags: ['catalog-list'] });
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ urls: ['http://x/a'], tags: ['catalog-list'] }),
      expect.stringMatching(/purga/i),
    );
  });
});

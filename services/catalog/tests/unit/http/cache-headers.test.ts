import { describe, expect, it } from 'vitest';
import { createCacheHeaders } from '../../../src/http/middleware/cache-headers.js';

const edge = { maxAge: 30, sMaxAge: 60, swr: 120 };

function fakeRes() {
  const headers: Record<string, string> = {};
  return {
    headers,
    setHeader: (k: string, v: string) => {
      headers[k.toLowerCase()] = v;
    },
    res: undefined as unknown,
  };
}

describe('createCacheHeaders', () => {
  it('200 público: Cache-Control configurable y X-Cache', () => {
    const h = createCacheHeaders({ edge, mode: 'url' });
    const r = fakeRes();
    h.publicOk(r as never, { hit: false });
    expect(r.headers['cache-control']).toBe(
      'public, max-age=30, s-maxage=60, stale-while-revalidate=120',
    );
    expect(r.headers['x-cache']).toBe('MISS');
    const r2 = fakeRes();
    h.publicOk(r2 as never, { hit: true });
    expect(r2.headers['x-cache']).toBe('HIT');
  });

  it('usa los valores configurados (p. ej. swr = 300)', () => {
    const h = createCacheHeaders({ edge: { maxAge: 0, sMaxAge: 10, swr: 300 }, mode: 'url' });
    const r = fakeRes();
    h.publicOk(r as never, { hit: true });
    expect(r.headers['cache-control']).toBe(
      'public, max-age=0, s-maxage=10, stale-while-revalidate=300',
    );
  });

  it('404 público: s-maxage de 15 s, sin swr', () => {
    const h = createCacheHeaders({ edge, mode: 'url' });
    const r = fakeRes();
    h.publicMissing(r as never, { hit: false });
    expect(r.headers['cache-control']).toBe('public, max-age=0, s-maxage=15');
    expect(r.headers['x-cache']).toBe('MISS');
  });

  it('Cache-Tag solo con CDN_PURGE_MODE=tag', () => {
    const url = createCacheHeaders({ edge, mode: 'url' });
    const tag = createCacheHeaders({ edge, mode: 'tag' });
    const a = fakeRes();
    url.publicOk(a as never, { hit: true, tags: ['catalog-list'] });
    expect(a.headers['cache-tag']).toBeUndefined();
    const b = fakeRes();
    tag.publicOk(b as never, { hit: true, tags: ['catalog-list', 'course-sql'] });
    expect(b.headers['cache-tag']).toBe('catalog-list,course-sql');
  });

  it('noStore: private, no-store y Vary: Authorization (rutas autenticadas y errores)', () => {
    const h = createCacheHeaders({ edge, mode: 'url' });
    const r = fakeRes();
    let called = false;
    h.noStore({} as never, r as never, () => {
      called = true;
    });
    expect(called).toBe(true);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(r.headers['vary']).toBe('Authorization');
  });

  it('publicDefault: no-store por defecto (los errores no se cachean) hasta que la ruta lo cambia', () => {
    const h = createCacheHeaders({ edge, mode: 'url' });
    const r = fakeRes();
    h.publicDefault({} as never, r as never, () => undefined);
    expect(r.headers['cache-control']).toBe('no-store');
    h.publicOk(r as never, { hit: true });
    expect(r.headers['cache-control']).toContain('s-maxage=60');
  });
});

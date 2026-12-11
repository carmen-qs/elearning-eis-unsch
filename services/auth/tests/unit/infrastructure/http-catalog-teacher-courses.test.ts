import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import { HttpCatalogTeacherCourses } from '../../../src/infrastructure/catalog/http-catalog-teacher-courses.js';

const ID = '0b6f3c1e-6a43-4a0f-9a63-3f1f2c1d5e77';
const C = '7c1d2e3f-1111-4a0f-9a63-3f1f2c1d5e77';
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('HttpCatalogTeacherCourses (spec 017, R-05)', () => {
  it('consulta los cursos activos del docente con el token de servicio', async () => {
    const fetchImpl = vi.fn(async () =>
      json(200, { items: [{ id: C, title: 'Redes', status: 'published' }] }),
    );
    const port = new HttpCatalogTeacherCourses(
      'http://catalog:3002',
      'tok',
      fetchImpl as typeof fetch,
    );
    expect(await port.activeCourses(ID)).toEqual([{ id: C, title: 'Redes', status: 'published' }]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      `http://catalog:3002/internal/teachers/${ID}/courses?status=published,in_review,coming_soon`,
    );
    expect((init.headers as Record<string, string>)['X-Internal-Token']).toBe('tok');
  });

  it('si el catálogo falla o responde algo inesperado lanza CATALOG_UNAVAILABLE (falla cerrada)', async () => {
    const down = new HttpCatalogTeacherCourses('http://c', 't', (async () =>
      json(502, {})) as typeof fetch);
    await expect(down.activeCourses(ID)).rejects.toMatchObject({ code: 'CATALOG_UNAVAILABLE' });
    const broken = new HttpCatalogTeacherCourses('http://c', 't', (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch);
    await expect(broken.activeCourses(ID)).rejects.toBeInstanceOf(DomainError);
    const odd = new HttpCatalogTeacherCourses('http://c', 't', (async () =>
      json(200, { items: 'x' })) as typeof fetch);
    await expect(odd.activeCourses(ID)).rejects.toMatchObject({ code: 'CATALOG_UNAVAILABLE' });
  });
});

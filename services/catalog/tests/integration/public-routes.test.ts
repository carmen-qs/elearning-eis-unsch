import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCategory, seedHiddenReview, seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

const CC = 'public, max-age=30, s-maxage=60, stale-while-revalidate=120';

describe('GET /courses', () => {
  it('catálogo vacío: 200 con lista vacía', async () => {
    const res = await request(h.app).get('/courses').expect(200);
    expect(res.body).toEqual({ items: [], page: 1, pageSize: 12, total: 0 });
  });

  it('X-Cache: MISS la primera vez y HIT la segunda, con Cache-Control público', async () => {
    await seedPublishedCourse(h, { title: 'SQL básico' });
    const first = await request(h.app).get('/courses?q=sql').expect(200);
    const second = await request(h.app).get('/courses?q=sql').expect(200);
    expect(first.headers['x-cache']).toBe('MISS');
    expect(second.headers['x-cache']).toBe('HIT');
    expect(first.headers['cache-control']).toBe(CC);
    expect(second.headers['cache-control']).toBe(CC);
    expect(second.body).toEqual(first.body);
    expect(second.body.items[0].title).toBe('SQL básico');
    expect(first.headers['cache-tag']).toBeUndefined();
  });

  it('URLs equivalentes comparten la misma entrada de caché', async () => {
    await seedPublishedCourse(h, { title: 'SQL básico' });
    await request(h.app).get('/courses?q=SQL&page=1').expect(200).expect('X-Cache', 'MISS');
    await request(h.app).get('/courses?page=1&q=sql').expect(200).expect('X-Cache', 'HIT');
    await request(h.app).get('/courses?q=%20sql%20').expect(200).expect('X-Cache', 'HIT');
  });

  it('la búsqueda ignora tildes y mayúsculas', async () => {
    await seedPublishedCourse(h, { title: 'Introducción a la programación' });
    const res = await request(h.app).get('/courses?q=PROGRAMACION').expect(200);
    expect(res.body.items.map((c: { title: string }) => c.title)).toEqual([
      'Introducción a la programación',
    ]);
  });

  it('SC-005: borradores, en revisión y rechazados no aparecen en listado ni búsqueda', async () => {
    await seedPublishedCourse(h, { title: 'Curso público' });
    for (const status of ['draft', 'in_review', 'rejected'] as const) {
      await seedPublishedCourse(h, { title: `Curso secreto ${status}`, status });
    }
    const list = await request(h.app).get('/courses').expect(200);
    expect(list.body.items.map((c: { title: string }) => c.title)).toEqual(['Curso público']);
    expect(list.body.total).toBe(1);
    const found = await request(h.app).get('/courses?q=secreto').expect(200);
    expect(found.body.items).toEqual([]);
    expect(JSON.stringify(list.body)).not.toMatch(/secreto/);
  });

  it.each([
    ['pageSize=51', /pageSize/],
    ['page=0', /page/],
    ['minRating=6', /minRating/],
    ['minPrice=500&maxPrice=100', /minPrice/],
    ['modality=gratis', /modality/],
    ['sort=relevance', /sort/],
    ['foo=1', /foo/],
    ['category=a&category=b', /category/],
    [`q=${'x'.repeat(101)}`, /\bq\b/],
  ])('400 en español con %s', async (qs, field) => {
    const res = await request(h.app).get(`/courses?${qs}`).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toMatch(/no son válidos/i);
    expect(JSON.stringify(res.body.error.details)).toMatch(field);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(res.body)).not.toMatch(/Invalid|expected|received/);
  });

  it('ignora la cabecera Authorization: es una ruta pública', async () => {
    await request(h.app).get('/courses').set('Authorization', 'Bearer basura').expect(200);
  });
});

describe('GET /courses/{slug}', () => {
  it('200 con el detalle y el temario; MISS y luego HIT', async () => {
    const c = await seedPublishedCourse(h, {
      title: 'SQL básico',
      sections: 2,
      lessonsPerSection: 3,
    });
    const a = await request(h.app).get(`/courses/${c.slug}`).expect(200);
    const b = await request(h.app).get(`/courses/${c.slug}`).expect(200);
    expect([a.headers['x-cache'], b.headers['x-cache']]).toEqual(['MISS', 'HIT']);
    expect(a.headers['cache-control']).toBe(CC);
    expect(a.body.sections).toHaveLength(2);
    expect(a.body.sections[1].lessons).toHaveLength(3);
    expect(a.body.lessonCount).toBe(6);
  });

  it('un curso gratuito muestra su ventana de acceso y el porcentaje para certificar', async () => {
    const c = await seedPublishedCourse(h, { modality: 'free_limited', minProgressPct: 85 });
    const res = await request(h.app).get(`/courses/${c.slug}`).expect(200);
    expect(res.body.accessWindow).toMatchObject({ state: 'open', minProgressPct: 85 });
  });

  it('un curso gratuito con la ventana vencida sigue accesible por su enlace (closed)', async () => {
    const c = await seedPublishedCourse(h, {
      modality: 'free_limited',
      accessStart: new Date(Date.now() - 20 * 86_400_000),
      accessEnd: new Date(Date.now() - 86_400_000),
    });
    const res = await request(h.app).get(`/courses/${c.slug}`).expect(200);
    expect(res.body.accessWindow.state).toBe('closed');
  });

  it('FR-002: borrador, en revisión y rechazado responden 404 idéntico al de un curso inexistente', async () => {
    const missing = await request(h.app).get('/courses/no-existe-abc123').expect(404);
    for (const status of ['draft', 'in_review', 'rejected'] as const) {
      const c = await seedPublishedCourse(h, { title: `Secreto ${status}`, status });
      const res = await request(h.app).get(`/courses/${c.slug}`).expect(404);
      expect(res.body.error.code).toBe(missing.body.error.code);
      expect(res.body.error.message).toBe(missing.body.error.message);
      expect(JSON.stringify(res.body)).not.toContain(c.slug);
      expect(JSON.stringify(res.body)).not.toContain(c.id);
    }
  });

  it('el 404 se cachea poco tiempo en el borde (s-maxage=15) y lleva X-Cache', async () => {
    const a = await request(h.app).get('/courses/no-existe-abc123').expect(404);
    const b = await request(h.app).get('/courses/no-existe-abc123').expect(404);
    expect(a.headers['cache-control']).toBe('public, max-age=0, s-maxage=15');
    expect([a.headers['x-cache'], b.headers['x-cache']]).toEqual(['MISS', 'HIT']);
  });

  it('un slug con formato inválido responde 400', async () => {
    await request(h.app).get('/courses/NO_VALIDO!').expect(400);
  });

  it('SC-005: tras una invalidación de la versión del curso el cambio se ve de inmediato', async () => {
    const c = await seedPublishedCourse(h, { title: 'Título viejo' });
    await request(h.app).get(`/courses/${c.slug}`).expect(200);
    await h.db.write.$executeRawUnsafe(
      `UPDATE catalog.courses SET title = 'Título nuevo' WHERE id = $1::uuid`,
      c.id,
    );
    expect((await request(h.app).get(`/courses/${c.slug}`)).body.title).toBe('Título viejo'); // aún en caché
    await h.redis.incr(`course:${c.slug}:ver`); // lo que hará el relé del outbox
    const fresh = await request(h.app).get(`/courses/${c.slug}`).expect(200);
    expect([fresh.headers['x-cache'], fresh.body.title]).toEqual(['MISS', 'Título nuevo']);
  });
});

describe('GET /courses/{slug}/reviews', () => {
  it('lista las reseñas visibles con total y promedio, y la caché responde HIT', async () => {
    const c = await seedPublishedCourse(h, { ratings: [5, 4, 3] });
    await seedHiddenReview(h, c.id);
    const a = await request(h.app).get(`/courses/${c.slug}/reviews?pageSize=2`).expect(200);
    const b = await request(h.app).get(`/courses/${c.slug}/reviews?pageSize=2`).expect(200);
    expect(a.body).toMatchObject({
      page: 1,
      pageSize: 2,
      total: 3,
      rating: { average: 4, count: 3 },
    });
    expect(a.body.items).toHaveLength(2);
    expect(JSON.stringify(a.body)).not.toMatch(/inapropiado|hidden/i);
    expect([a.headers['x-cache'], b.headers['x-cache']]).toEqual(['MISS', 'HIT']);
  });

  it('404 si el curso no está publicado o no existe; 400 con paginación inválida', async () => {
    const c = await seedPublishedCourse(h, { status: 'draft' });
    await request(h.app).get(`/courses/${c.slug}/reviews`).expect(404);
    await request(h.app).get('/courses/no-existe-abc123/reviews').expect(404);
    const ok = await seedPublishedCourse(h, {});
    await request(h.app).get(`/courses/${ok.slug}/reviews?pageSize=500`).expect(400);
  });
});

describe('GET /categories', () => {
  it('lista las categorías por nombre con caché', async () => {
    await seedCategory(h, { name: 'Redes', slug: 'redes' });
    await seedCategory(h, { name: 'Bases de datos', slug: 'bases-de-datos' });
    const a = await request(h.app).get('/categories').expect(200);
    const b = await request(h.app).get('/categories').expect(200);
    expect(a.body.items.map((c: { name: string }) => c.name)).toEqual(['Bases de datos', 'Redes']);
    expect([a.headers['x-cache'], b.headers['x-cache']]).toEqual(['MISS', 'HIT']);
    expect(a.headers['cache-control']).toBe(CC);
  });
});

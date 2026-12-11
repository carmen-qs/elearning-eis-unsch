import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';
import { seedPublishedCourse } from './helpers/seed.js';

const TOKEN = 'token-interno-de-prueba';
let h: Harness;
beforeAll(async () => {
  h = await startHarness({ INTERNAL_API_TOKEN: TOKEN });
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

/** Spec 017 (R-05): auth pregunta los cursos activos de un docente antes de quitarle el rol. */
describe('GET /internal/teachers/{teacherId}/courses', () => {
  it('lista los cursos del docente filtrados por estado, solo con el token de servicio', async () => {
    const teacherId = randomUUID();
    const pub = await seedPublishedCourse(h, { teacherId, title: 'Curso publicado' });
    const rev = await seedPublishedCourse(h, {
      teacherId,
      title: 'En revisión',
      status: 'in_review',
    });
    const soon = await seedPublishedCourse(h, {
      teacherId,
      title: 'Pronto',
      status: 'coming_soon',
    });
    await seedPublishedCourse(h, { teacherId, title: 'Borrador', status: 'draft' });
    await seedPublishedCourse(h, { teacherId: randomUUID(), title: 'De otro' });

    const res = await request(h.app)
      .get(`/internal/teachers/${teacherId}/courses?status=published,in_review,coming_soon`)
      .set('X-Internal-Token', TOKEN);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const items = res.body.items as Array<{ id: string; title: string; status: string }>;
    expect(items.map((c) => c.id).sort()).toEqual([pub.id, rev.id, soon.id].sort());
    expect(items.find((c) => c.id === soon.id)).toEqual({
      id: soon.id,
      title: 'Pronto',
      status: 'coming_soon',
    });

    const all = await request(h.app)
      .get(`/internal/teachers/${teacherId}/courses`)
      .set('X-Internal-Token', TOKEN);
    expect(all.body.items).toHaveLength(4);
  });

  it('401 sin token; 400 con id o estado inválidos; sin cursos devuelve lista vacía', async () => {
    const id = randomUUID();
    expect((await request(h.app).get(`/internal/teachers/${id}/courses`)).status).toBe(401);
    const get = (path: string) => request(h.app).get(path).set('X-Internal-Token', TOKEN);
    expect((await get('/internal/teachers/xyz/courses')).status).toBe(400);
    expect((await get(`/internal/teachers/${id}/courses?status=otro`)).status).toBe(400);
    const empty = await get(`/internal/teachers/${id}/courses`);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ items: [] });
  });
});

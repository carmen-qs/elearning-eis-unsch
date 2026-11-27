import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
let server: Server;
beforeAll(async () => {
  h = await startHarness();
  server = h.app.listen(0);
});
afterAll(async () => {
  server.close();
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
  vi.restoreAllMocks();
});

/** Hace que cada consulta a la base de datos tarde, para que las peticiones se solapen de verdad. */
function slowDown<K extends 'getCourse' | 'listCourses'>(method: K, ms = 150) {
  const reads = h.container.publicDeps.reads;
  const original = reads[method].bind(reads) as (...a: unknown[]) => Promise<unknown>;
  return vi.spyOn(reads, method).mockImplementation((async (...args: unknown[]) => {
    await new Promise((r) => setTimeout(r, ms));
    return original(...args);
  }) as never);
}

describe('single-flight contra la estampida (SC-002, ADR-015)', () => {
  it('200 peticiones simultáneas a un detalle recién invalidado hacen UNA consulta a la base de datos', async () => {
    const c = await seedPublishedCourse(h, { title: 'Curso popular', ratings: [5, 4] });
    const spy = slowDown('getCourse');
    const results = await Promise.all(
      Array.from({ length: 200 }, () => request(server).get(`/courses/${c.slug}`)),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(new Set(results.map((r) => r.body.title))).toEqual(new Set(['Curso popular']));
    const xcache = results.map((r) => r.headers['x-cache']);
    expect(xcache.filter((x) => x === 'MISS')).toHaveLength(1);
    expect(xcache.filter((x) => x === 'HIT')).toHaveLength(199);
  });

  it('también protege el listado con filtros', async () => {
    for (let i = 0; i < 3; i++) await seedPublishedCourse(h, { title: `SQL ${i}` });
    const spy = slowDown('listCourses');
    const results = await Promise.all(
      Array.from({ length: 100 }, () => request(server).get('/courses?q=sql&sort=newest')),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.status === 200 && r.body.total === 3)).toBe(true);
  });

  it('tras invalidar la versión, la siguiente ráfaga vuelve a hacer una sola consulta con el dato nuevo', async () => {
    const c = await seedPublishedCourse(h, { title: 'Antes' });
    await request(server).get(`/courses/${c.slug}`).expect(200);
    await h.db.write.$executeRawUnsafe(
      `UPDATE catalog.courses SET title='Después' WHERE id=$1::uuid`,
      c.id,
    );
    await h.redis.incr(`course:${c.slug}:ver`);
    const spy = slowDown('getCourse');
    const results = await Promise.all(
      Array.from({ length: 50 }, () => request(server).get(`/courses/${c.slug}`)),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(new Set(results.map((r) => r.body.title))).toEqual(new Set(['Después']));
  });

  it('un slug inexistente tampoco multiplica las consultas (caché negativa)', async () => {
    const spy = slowDown('getCourse', 50);
    const results = await Promise.all(
      Array.from({ length: 60 }, () => request(server).get('/courses/no-existe-zzzzzz')),
    );
    expect(results.every((r) => r.status === 404)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    await request(server).get('/courses/no-existe-zzzzzz').expect(404);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

describe('resiliencia de la lectura pública', () => {
  it('con Redis detenido las rutas públicas siguen respondiendo 200 con X-Cache: MISS', async () => {
    h = await startHarness();
    const c = await seedPublishedCourse(h, { title: 'SQL básico' });
    await request(h.app).get(`/courses/${c.slug}`).expect(200).expect('X-Cache', 'MISS');
    await h.stopRedis();
    for (const path of [
      `/courses/${c.slug}`,
      '/courses',
      '/categories',
      `/courses/${c.slug}/reviews`,
    ]) {
      const res = await request(h.app).get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers['x-cache'], path).toBe('MISS');
    }
    expect((await request(h.app).get('/courses?q=sql')).body.items[0].title).toBe('SQL básico');
  });

  it('con Redis detenido un slug inexistente sigue siendo 404 (no 500)', async () => {
    h = await startHarness();
    await h.stopRedis();
    await request(h.app).get('/courses/no-existe-abc123').expect(404);
  });

  it('con la réplica apuntando a un puerto sin servicio responde 200 desde el primario', async () => {
    h = await startHarness({ DATABASE_REPLICA_URL: 'postgresql://eis:x@127.0.0.1:1/eis' });
    const c = await seedPublishedCourse(h, { title: 'SQL básico' });
    const res = await request(h.app).get(`/courses/${c.slug}`).expect(200);
    expect(res.body.title).toBe('SQL básico');
    const list = await request(h.app).get('/courses').expect(200);
    expect(list.body.total).toBe(1);
  });
});

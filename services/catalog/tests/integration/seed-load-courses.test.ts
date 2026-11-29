import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});

const run = (count: number) =>
  execFileSync('node', ['scripts/seed-load-courses.mjs', String(count)], {
    cwd: new URL('../../', import.meta.url).pathname,
    env: { ...process.env, DIRECT_URL: h.config.directUrl!, ALLOW_LOAD_SEED: 'true' },
    encoding: 'utf8',
  });

describe('scripts/seed-load-courses.mjs (datos para tests/load/catalog-read.js)', () => {
  it('siembra cursos publicados con temario y reseñas que la API pública devuelve', async () => {
    run(40);
    const list = await request(h.app).get('/courses?pageSize=50').expect(200);
    expect(list.body.total).toBe(40);
    const [first] = list.body.items;
    const detail = await request(h.app).get(`/courses/${first.slug}`).expect(200);
    expect(detail.body.sections.length).toBeGreaterThan(0);
    expect(detail.body.lessonCount).toBeGreaterThan(0);
    const withReviews = (
      await h.db.write.$queryRaw<
        Array<{ n: bigint }>
      >`SELECT count(*) n FROM catalog.courses WHERE rating_count > 0`
    )[0]!;
    expect(Number(withReviews.n)).toBeGreaterThan(0);
  });

  it('la valoración desnormalizada coincide con las reseñas sembradas', async () => {
    const bad = await h.db.write.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) n FROM catalog.courses c
       WHERE c.rating_sum <> COALESCE((SELECT sum(rating) FROM catalog.reviews r WHERE r.course_id = c.id AND r.hidden_at IS NULL), 0)
          OR c.rating_count <> (SELECT count(*) FROM catalog.reviews r WHERE r.course_id = c.id AND r.hidden_at IS NULL)`;
    expect(Number(bad[0]!.n)).toBe(0);
  });

  it('es idempotente: ejecutarlo otra vez no duplica', async () => {
    run(40);
    expect((await request(h.app).get('/courses?pageSize=1').expect(200)).body.total).toBe(40);
  });

  it('se niega a ejecutarse sin confirmación explícita', () => {
    expect(() =>
      execFileSync('node', ['scripts/seed-load-courses.mjs', '5'], {
        cwd: new URL('../../', import.meta.url).pathname,
        env: { ...process.env, DIRECT_URL: h.config.directUrl!, ALLOW_LOAD_SEED: '' },
        stdio: 'pipe',
      }),
    ).toThrow();
  });
});

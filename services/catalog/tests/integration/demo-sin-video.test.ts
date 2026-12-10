import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness } from './helpers/harness.js';

// Spec 015 (US6, FR-026, data-model.md §1.3): las clases demo con IDs de video de prueba quedan «sin video» y el
// asistente recibe `lesson.video.removed` por cada una. La migración se vuelve a aplicar aquí sobre datos sembrados
// (el arnés ya la aplicó sobre la base vacía) para probar su efecto y que es idempotente.

const DIR = fileURLToPath(new URL('../../prisma/migrations/', import.meta.url));
const MIGRATION = readdirSync(DIR).find((d) => d.endsWith('_demo_sin_video'));
const sql = () => readFileSync(`${DIR}${MIGRATION}/migration.sql`, 'utf8');

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => h.stop());
beforeEach(async () => h.reset());

const lessonsOf = (courseId: string) =>
  h.db.write.$queryRawUnsafe<
    Array<{ id: string; uid: string | null; title: string; duration: number }>
  >(
    `SELECT id, stream_video_uid AS uid, title, duration_seconds AS duration FROM catalog.lessons
      WHERE course_id = '${courseId}'::uuid ORDER BY position`,
  );
const removedEvents = () =>
  h.db.write.$queryRawUnsafe<Array<{ payload: { type: string; payload: Record<string, string> } }>>(
    `SELECT payload FROM catalog.outbox WHERE kind = 'event' AND payload->>'type' = 'lesson.video.removed'`,
  );

describe('migración demo sin video', () => {
  it('existe y deja sin video solo los IDs de prueba, con un evento por clase; es idempotente', async () => {
    expect(MIGRATION).toBeDefined();
    const demo = await seedPublishedCourse(h, {});
    const real = await seedPublishedCourse(h, {});
    const [d1] = await lessonsOf(demo.id);
    const [r1] = await lessonsOf(real.id);
    await h.db.write.$executeRawUnsafe(
      `UPDATE catalog.lessons SET stream_video_uid = 'demo0a1b2x' WHERE id = '${d1!.id}'::uuid`,
    );
    await h.db.write.$executeRawUnsafe(
      `UPDATE catalog.lessons SET stream_video_uid = '${'a'.repeat(32)}' WHERE id = '${r1!.id}'::uuid`,
    );
    await h.db.write.$executeRawUnsafe(`DELETE FROM catalog.outbox`);

    await h.db.write.$executeRawUnsafe(sql());
    const after = await lessonsOf(demo.id);
    expect(after[0]).toEqual({ ...d1, uid: null }); // conserva título, orden y duración
    expect((await lessonsOf(real.id))[0]!.uid).toBe('a'.repeat(32));
    const events = await removedEvents();
    expect(events.map((e) => e.payload.payload)).toEqual([
      { lessonId: d1!.id, courseId: demo.id, videoId: 'demo0a1b2x' },
    ]);

    await h.db.write.$executeRawUnsafe(sql()); // otra vez: nada cambia ni se duplica
    expect(await removedEvents()).toHaveLength(1);
    const left = await h.db.write.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM catalog.lessons WHERE stream_video_uid ~ '^demo[A-Za-z0-9]*x$'`,
    );
    expect(Number(left[0]!.n)).toBe(0);
  });
});

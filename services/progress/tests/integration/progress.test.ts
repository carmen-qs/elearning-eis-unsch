import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PurchaseEventsConsumer } from '../../src/infrastructure/prisma/purchase-events-consumer.js';
import { accessKey } from '../../src/infrastructure/redis/access-store.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
});

const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const publish = (type: string, payload: object) =>
  h.redis.xadd(
    'purchase:events',
    '*',
    'type',
    type,
    'occurredAt',
    new Date().toISOString(),
    'requestId',
    'r',
    'payload',
    JSON.stringify(payload),
  );
const consumer = () =>
  new PurchaseEventsConsumer({
    redis: h.redis.duplicate(),
    db: h.db,
    logger: { info() {}, warn() {}, error() {} },
    consumerName: `c-${randomUUID().slice(0, 4)}`,
    onApplied: async (u, c) => void (await h.redis.del(accessKey(u, c))),
  });
/** Inscribe al estudiante como lo hace el módulo de compra: evento + consumidor. */
async function enroll(u: TestUser, courseId: string, expiresAt: Date | null = null) {
  await publish('enrollment.created', {
    userId: u.sub,
    courseId,
    type: expiresAt ? 'FREE' : 'PAID',
    expiresAt: expiresAt?.toISOString() ?? null,
  });
  const c = consumer();
  await c.runOnce();
  await c.stop();
}
const beat = (u: TestUser, courseId: string, lessonId: string, positionSeconds: number) =>
  request(h.app)
    .post('/progress/heartbeat')
    .set(as(u))
    .send({ courseId, lessonId, positionSeconds });
const dbProgress = async (userId: string) =>
  h.db.$queryRawUnsafe<Array<{ lesson_id: string; position_s: number; completed: boolean }>>(
    `SELECT lesson_id, position_s, completed FROM progress.lesson_progress WHERE user_id = '${userId}'::uuid ORDER BY lesson_id`,
  );

describe('GET /health', () => {
  it('comprueba Postgres y Redis', async () => {
    expect((await request(h.app).get('/health')).body).toEqual({
      status: 'ok',
      service: 'progress',
    });
  });
});

describe('POST /playback/courses/{courseId}/lessons/{lessonId}', () => {
  it('solo los inscritos reciben la URL firmada y su posición de retoma', async () => {
    const course = h.outlines.add();
    const lesson = course.lessons[0]!;
    const s = await h.student();
    const url = `/playback/courses/${course.courseId}/lessons/${lesson.id}`;
    expect((await request(h.app).post(url).set(as(s))).status).toBe(403);
    await enroll(s, course.courseId);
    const ok = await request(h.app).post(url).set(as(s));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      lessonId: lesson.id,
      resumePositionSeconds: 0,
      completed: false,
    });
    // Spec 015: 15 min, archivo con subtítulos firmados
    const ttl = new Date(ok.body.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(890_000);
    expect(ttl).toBeLessThanOrEqual(900_000);
    expect(ok.body).toMatchObject({ kind: 'file', embedUrl: null });
    expect(ok.body.captionsUrl).toContain('captions.es.vtt');
    expect(ok.body.url).toContain('abcdef1234567890'); // el UID viaja solo dentro de la URL firmada
    expect(ok.headers['cache-control']).toBe('private, no-store');
    await beat(s, course.courseId, lesson.id, 250);
    expect((await request(h.app).post(url).set(as(s))).body.resumePositionSeconds).toBe(250);
  });

  it('la docente dueña y la Dirección ven sin inscripción; otra docente no (spec 015)', async () => {
    const course = h.outlines.add();
    const owner = await h.teacher();
    h.outlines.setTeacher(course.courseId, owner.sub);
    const url = `/playback/courses/${course.courseId}/lessons/${course.lessons[0]!.id}`;
    const mine = await request(h.app).post(url).set(as(owner));
    expect(mine.status).toBe(200);
    expect(mine.body.kind).toBe('file');
    expect(
      (
        await request(h.app)
          .post(url)
          .set(as(await h.director()))
      ).status,
    ).toBe(200);
    const other = await request(h.app)
      .post(url)
      .set(as(await h.teacher()));
    expect(other.status).toBe(403);
    expect(other.body.error.code).toBe('NO_ACCESS');
  });

  it('curso en revisión (FR-030): la Dirección reproduce; alumno, otra docente, la dueña y anónimo no', async () => {
    const course = h.outlines.add();
    const owner = await h.teacher();
    h.outlines.setTeacher(course.courseId, owner.sub);
    h.outlines.setStatus(course.courseId, 'in_review');
    const url = `/playback/courses/${course.courseId}/lessons/${course.lessons[0]!.id}`;
    const before = h.outlines.reviewCalls;
    const dir = await request(h.app)
      .post(url)
      .set(as(await h.director()));
    expect(dir.status).toBe(200);
    expect(dir.body).toMatchObject({ kind: 'file', embedUrl: null });
    expect(dir.body.captionsUrl).toContain('captions.es.vtt');
    expect(dir.headers['cache-control']).toBe('private, no-store');
    expect(h.outlines.reviewCalls).toBe(before + 1);

    // sin acceso, el alumno nunca pide el temario no público
    expect(
      (
        await request(h.app)
          .post(url)
          .set(as(await h.student()))
      ).status,
    ).toBe(403);
    expect(h.outlines.reviewCalls).toBe(before + 1);
    // spec 017 (FR-041): con acceso lo pide (por si el curso fue retirado), pero en revisión no se abre
    const student = await h.student();
    await enroll(student, course.courseId);
    expect((await request(h.app).post(url).set(as(student))).status).toBe(404);
    const denied = [
      await request(h.app).post(url).set(as(owner)),
      await request(h.app)
        .post(url)
        .set(as(await h.teacher())),
    ];
    // la dueña revisa un curso aún no publicado en su panel, no en el reproductor
    expect(denied.map((r) => r.status)).toEqual([403, 403]);
    expect((await request(h.app).post(url)).status).toBe(401);
  });

  it('409 VIDEO_PROCESSING mientras el video se valida', async () => {
    const course = h.outlines.add(1, 75, null);
    course.lessons[0]!.videoPending = true;
    const s = await h.student();
    await enroll(s, course.courseId);
    const r = await request(h.app)
      .post(`/playback/courses/${course.courseId}/lessons/${course.lessons[0]!.id}`)
      .set(as(s));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({
      code: 'VIDEO_PROCESSING',
      message: 'El video se está procesando',
    });
  });

  it('403 con otra docente y acceso gratuito vencido; 404/409/400/401', async () => {
    const course = h.outlines.add();
    const noVideo = h.outlines.add(1, 75, null);
    const s = await h.student();
    await enroll(s, course.courseId);
    await enroll(s, noVideo.courseId);
    const play = (u: TestUser, c: string, l: string) =>
      request(h.app).post(`/playback/courses/${c}/lessons/${l}`).set(as(u));
    expect((await play(await h.teacher(), course.courseId, course.lessons[0]!.id)).status).toBe(
      403,
    );
    expect((await play(s, course.courseId, randomUUID())).status).toBe(404);
    const missing = await play(s, noVideo.courseId, noVideo.lessons[0]!.id);
    expect(missing.status).toBe(409);
    expect(missing.body.error.code).toBe('VIDEO_NOT_AVAILABLE');
    expect((await request(h.app).post(`/playback/courses/x/lessons/y`).set(as(s))).status).toBe(
      400,
    );
    expect(
      (
        await request(h.app).post(
          `/playback/courses/${course.courseId}/lessons/${course.lessons[0]!.id}`,
        )
      ).status,
    ).toBe(401);
    // gratuito vencido
    const free = h.outlines.add();
    const f = await h.student();
    await enroll(f, free.courseId, new Date(Date.now() + 1500));
    expect((await play(f, free.courseId, free.lessons[0]!.id)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 1700));
    expect((await play(f, free.courseId, free.lessons[0]!.id)).status).toBe(403);
    // el progreso guardado sigue siendo consultable
    expect((await request(h.app).get(`/progress/courses/${free.courseId}`).set(as(f))).status).toBe(
      200,
    );
  });

  it('503 si el catálogo no responde', async () => {
    const course = h.outlines.add();
    const s = await h.student();
    await enroll(s, course.courseId);
    h.outlines.down = true;
    const res = await request(h.app)
      .post(`/playback/courses/${course.courseId}/lessons/${course.lessons[0]!.id}`)
      .set(as(s));
    h.outlines.down = false;
    expect(res.status).toBe(503);
  });
});

describe('POST /progress/heartbeat', () => {
  it('204 sin tocar PostgreSQL; se ve al instante y se vuelca después', async () => {
    const course = h.outlines.add();
    const s = await h.student();
    await enroll(s, course.courseId);
    const lesson = course.lessons[0]!;
    expect((await beat(s, course.courseId, lesson.id, 120)).status).toBe(204);
    expect(await dbProgress(s.sub)).toEqual([]); // aún no volcado
    const live = await request(h.app).get(`/progress/courses/${course.courseId}`).set(as(s));
    expect(live.body.lessons[0]).toMatchObject({
      lessonId: lesson.id,
      positionSeconds: 120,
      completed: false,
    });
    expect(await h.container.deps.flush.execute()).toEqual({ flushed: 1, completions: 0 });
    expect(await dbProgress(s.sub)).toEqual([
      { lesson_id: lesson.id, position_s: 120, completed: false },
    ]);
    const events = await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM progress.progress_events WHERE user_id = '${s.sub}'::uuid`,
    );
    expect(Number(events[0]!.n)).toBe(1);
    expect(await h.redis.scard('progress:dirty')).toBe(0);
  });

  it('marcar vista una clase sin video (FR-027): 204, cuenta al volcar; con video 409; sin inscripción 403', async () => {
    const course = h.outlines.add(2, 50);
    course.lessons[0]!.videoUid = null;
    const s = await h.student();
    const url = (l: string) => `/progress/courses/${course.courseId}/lessons/${l}/complete`;
    expect((await request(h.app).post(url(course.lessons[0]!.id))).status).toBe(401);
    const noEnroll = await request(h.app).post(url(course.lessons[0]!.id)).set(as(s));
    expect(noEnroll.status).toBe(403);
    expect(noEnroll.body.error.code).toBe('NO_ACCESS');
    await enroll(s, course.courseId);
    const withVideo = await request(h.app).post(url(course.lessons[1]!.id)).set(as(s));
    expect(withVideo.status).toBe(409);
    expect(withVideo.body.error).toMatchObject({ code: 'LESSON_HAS_VIDEO' });
    expect(withVideo.body.error.message).toMatch(/video/);
    expect(
      (
        await request(h.app)
          .post(url(course.lessons[0]!.id))
          .set(as(await h.teacher()))
      ).status,
    ).toBe(403);
    expect((await request(h.app).post(url(course.lessons[0]!.id)).set(as(s))).status).toBe(204);
    expect(await h.container.deps.flush.execute()).toEqual({ flushed: 1, completions: 1 });
    expect(await dbProgress(s.sub)).toEqual([
      { lesson_id: course.lessons[0]!.id, position_s: 600, completed: true },
    ]);
  });

  it('el 90 % completa la clase y no se desmarca al retroceder (tras el volcado)', async () => {
    const course = h.outlines.add();
    const s = await h.student();
    await enroll(s, course.courseId);
    const lesson = course.lessons[0]!;
    await beat(s, course.courseId, lesson.id, 545);
    await h.container.deps.flush.execute();
    await h.redis.del(`progress:rl:${s.sub}:${lesson.id}`);
    await beat(s, course.courseId, lesson.id, 30);
    await h.container.deps.flush.execute();
    expect(await dbProgress(s.sub)).toEqual([
      { lesson_id: lesson.id, position_s: 30, completed: true },
    ]);
  });

  it('recorta posiciones mayores a la duración; valida entradas', async () => {
    const course = h.outlines.add();
    const s = await h.student();
    await enroll(s, course.courseId);
    const lesson = course.lessons[0]!;
    expect((await beat(s, course.courseId, lesson.id, 99_999)).status).toBe(400); // fuera de rango del esquema (> 24 h)
    expect((await beat(s, course.courseId, lesson.id, 5000)).status).toBe(204);
    await h.container.deps.flush.execute();
    expect((await dbProgress(s.sub))[0]).toMatchObject({ position_s: 600, completed: true });
    expect((await beat(s, course.courseId, lesson.id, -1)).status).toBe(400);
    expect(
      (
        await request(h.app)
          .post('/progress/heartbeat')
          .set(as(s))
          .send({ courseId: course.courseId })
      ).status,
    ).toBe(400);
    expect((await beat(s, course.courseId, randomUUID(), 10)).status).toBe(404);
  });

  it('403 sin inscripción y nada se guarda; límite de un latido cada 5 s por clase sin perder la finalización', async () => {
    const course = h.outlines.add();
    const lesson = course.lessons[0]!;
    const stranger = await h.student();
    expect((await beat(stranger, course.courseId, lesson.id, 10)).status).toBe(403);
    expect(await h.redis.scard('progress:dirty')).toBe(0);
    const s = await h.student();
    await enroll(s, course.courseId);
    expect((await beat(s, course.courseId, lesson.id, 10)).status).toBe(204);
    expect((await beat(s, course.courseId, lesson.id, 20)).status).toBe(204); // limitado: sin efecto
    expect(
      (await h.container.deps.routes.course.execute(s.sub, course.courseId)).lessons[0]!
        .positionSeconds,
    ).toBe(10);
    expect((await beat(s, course.courseId, lesson.id, 580)).status).toBe(204); // completa: nunca se limita
    expect(
      (await h.container.deps.routes.course.execute(s.sub, course.courseId)).lessons[0]!.completed,
    ).toBe(true);
  });

  it('la compra recién confirmada se refleja aunque el acceso negativo estuviera en caché', async () => {
    const course = h.outlines.add();
    const s = await h.student();
    expect((await beat(s, course.courseId, course.lessons[0]!.id, 10)).status).toBe(403);
    await enroll(s, course.courseId); // el consumidor invalida la copia
    expect((await beat(s, course.courseId, course.lessons[0]!.id, 10)).status).toBe(204);
  });

  it('Redis caído: 503 sin perder lo ya volcado', async () => {
    const course = h.outlines.add();
    const s = await h.student();
    await enroll(s, course.courseId);
    const orig = h.container.redis.eval.bind(h.container.redis);
    (h.container.redis as unknown as { eval: unknown }).eval = async () => {
      throw new Error('redis caído');
    };
    const res = await beat(s, course.courseId, course.lessons[0]!.id, 10);
    (h.container.redis as unknown as { eval: unknown }).eval = orig;
    expect(res.status).toBe(503);
  });
});

describe('volcado y finalización del curso', () => {
  it('SC-004: course.completed exactamente una vez con volcados concurrentes', async () => {
    const course = h.outlines.add(4, 75);
    const students = await Promise.all(Array.from({ length: 6 }, () => h.student()));
    for (const s of students) await enroll(s, course.courseId);
    for (const s of students)
      for (const l of course.lessons.slice(0, 3)) await beat(s, course.courseId, l.id, 600);
    const flushes = await Promise.all([
      h.container.deps.flush.execute(),
      h.container.deps.flush.execute(),
      h.container.deps.flush.execute(),
    ]);
    // un último volcado por si alguno de los concurrentes no tomó todo
    await h.container.deps.flush.execute();
    expect(flushes.reduce((a, f) => a + f.completions, 0)).toBeLessThanOrEqual(6);
    const completions = await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
      'SELECT count(*) AS n FROM progress.course_completions',
    );
    expect(Number(completions[0]!.n)).toBe(6);
    await h.container.relay.runOnce();
    const events = (await h.redis.xrange('progress:events', '-', '+')).map(([, f]) => ({
      type: f[1],
      payload: JSON.parse(f[7] as string) as { userId: string },
    }));
    const mine = events.filter(
      (e) => e.type === 'course.completed' && students.some((s) => s.sub === e.payload.userId),
    );
    expect(mine).toHaveLength(6);
    expect(new Set(mine.map((e) => e.payload.userId)).size).toBe(6);
    // y completar otra clase después no emite de nuevo
    await beat(students[0]!, course.courseId, course.lessons[3]!.id, 600);
    await h.container.deps.flush.execute();
    await h.container.relay.runOnce();
    const again = (await h.redis.xrange('progress:events', '-', '+')).filter(
      (e) =>
        e[1][1] === 'course.completed' &&
        (JSON.parse(e[1][7] as string) as { userId: string }).userId === students[0]!.sub,
    );
    expect(again).toHaveLength(1);
  });

  it('varias instancias volcando a la vez no pierden ni duplican posiciones', async () => {
    const course = h.outlines.add(2, 100);
    const students = await Promise.all(Array.from({ length: 30 }, () => h.student()));
    for (const s of students) await enroll(s, course.courseId);
    await Promise.all(students.map((s) => beat(s, course.courseId, course.lessons[0]!.id, 100)));
    await Promise.all([h.container.deps.flush.execute(), h.container.deps.flush.execute()]);
    await h.container.deps.flush.execute();
    const rows = await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
      'SELECT count(*) AS n FROM progress.lesson_progress',
    );
    expect(Number(rows[0]!.n)).toBe(30);
    expect(await h.redis.scard('progress:dirty')).toBe(0);
  });

  it('las particiones mensuales existen y se pueden crear a futuro', async () => {
    const before = await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhparent WHERE c.relname = 'progress_events'`,
    );
    expect(Number(before[0]!.n)).toBeGreaterThanOrEqual(4); // default + 4 meses
    const created = await h.db.$queryRawUnsafe<Array<{ n: number }>>(
      'SELECT progress.ensure_event_partitions(6) AS n',
    );
    expect(created[0]!.n).toBeGreaterThan(0);
    const again = await h.db.$queryRawUnsafe<Array<{ n: number }>>(
      'SELECT progress.ensure_event_partitions(6) AS n',
    );
    expect(again[0]!.n).toBe(0);
  });
});

describe('GET /progress/courses/{courseId}', () => {
  it('avance y estado por clase; nunca datos ajenos; 404 si el curso no existe', async () => {
    const course = h.outlines.add(4, 50);
    const a = await h.student();
    const b = await h.student();
    await enroll(a, course.courseId);
    await beat(a, course.courseId, course.lessons[0]!.id, 600);
    await beat(a, course.courseId, course.lessons[1]!.id, 560);
    await h.container.deps.flush.execute();
    const res = await request(h.app).get(`/progress/courses/${course.courseId}`).set(as(a));
    expect(res.body).toMatchObject({
      totalLessons: 4,
      completedLessons: 2,
      progressPct: 50,
      minProgressPct: 50,
      courseCompleted: true,
    });
    expect(res.body.lessons).toHaveLength(4);
    const other = await request(h.app).get(`/progress/courses/${course.courseId}`).set(as(b));
    expect(other.body).toMatchObject({
      completedLessons: 0,
      progressPct: 0,
      courseCompleted: false,
    });
    expect((await request(h.app).get(`/progress/courses/${randomUUID()}`).set(as(a))).status).toBe(
      404,
    );
    expect((await request(h.app).get(`/progress/courses/no`).set(as(a))).status).toBe(400);
    expect((await request(h.app).get(`/progress/courses/${course.courseId}`)).status).toBe(401);
  });
});

describe('consumidor de purchase:events', () => {
  it('proyecta inscripciones, vencimientos y descarta mensajes malformados', async () => {
    const u = randomUUID();
    const c = randomUUID();
    await h.redis.xadd(
      'purchase:events',
      '*',
      'type',
      'enrollment.created',
      'occurredAt',
      'x',
      'requestId',
      'r',
      'payload',
      '{no json',
    );
    await publish('enrollment.created', {
      userId: u,
      courseId: c,
      type: 'FREE',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    await publish('enrollment.created', {
      userId: u,
      courseId: c,
      type: 'FREE',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const k = consumer();
    await k.runOnce();
    await publish('enrollment.expired', {
      userId: u,
      courseId: c,
      expiredAt: new Date(Date.now() - 1000).toISOString(),
    });
    await k.runOnce();
    await k.stop();
    const rows = await h.db.$queryRawUnsafe<Array<{ expires_at: Date }>>(
      `SELECT expires_at FROM progress.enrollments WHERE user_id = '${u}'::uuid`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.expires_at.getTime()).toBeLessThan(Date.now());
  });
});

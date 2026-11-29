import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CourseCompletedConsumer } from '../../src/infrastructure/redis/course-completed-consumer.js';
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
const publish = (payload: object | string, type = 'course.completed') =>
  h.redis.xadd(
    'progress:events',
    '*',
    'type',
    type,
    'occurredAt',
    new Date().toISOString(),
    'requestId',
    'req-1',
    'payload',
    typeof payload === 'string' ? payload : JSON.stringify(payload),
  );
const completed = (userId: string, courseId: string) => ({
  userId,
  courseId,
  completedAt: new Date().toISOString(),
  progressPct: 100,
});
const consumer = (name = `c-${randomUUID().slice(0, 4)}`, claimIdleMs = 60_000) =>
  new CourseCompletedConsumer({
    redis: h.redis.duplicate(),
    issue: h.container.deps.issue,
    logger: { info() {}, warn() {}, error() {} },
    consumerName: name,
    claimIdleMs,
  });
async function run(c = consumer()) {
  const n = await c.runOnce();
  await c.stop();
  return n;
}
const count = async () =>
  Number(
    (
      await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
        'SELECT count(*) AS n FROM certificate.certificates',
      )
    )[0]!.n,
  );
const issuedEvents = async (userId: string) =>
  (await h.redis.xrange('certificate:events', '-', '+'))
    .map(([, f]) => ({
      type: f[1],
      payload: JSON.parse(f[7] as string) as { userId: string; code: string },
    }))
    .filter((e) => e.payload.userId === userId);

/** Un estudiante con sesión y un curso completado en el sistema simulado. */
async function setup(name = 'Ana Quispe Huamán') {
  const s = await h.student(name);
  h.users.add(s.sub, name);
  const courseId = h.courses.add('Algoritmos y estructuras de datos', 'Dr. José Pérez');
  return { s, courseId };
}

describe('GET /health', () => {
  it('comprueba Postgres y Redis', async () => {
    expect((await request(h.app).get('/health')).body).toEqual({
      status: 'ok',
      service: 'certificate',
    });
  });
});

describe('emisión desde course.completed (US1)', () => {
  it('emite un certificado con PDF y publica certificate.issued', async () => {
    const { s, courseId } = await setup();
    await publish(completed(s.sub, courseId));
    expect(await run()).toBe(1);
    expect(await count()).toBe(1);
    const list = await request(h.app).get('/certificates/me').set(as(s));
    expect(list.body.items).toHaveLength(1);
    const cert = list.body.items[0];
    expect(cert).toMatchObject({
      courseId,
      courseTitle: 'Algoritmos y estructuras de datos',
      teacherName: 'Dr. José Pérez',
    });
    expect(cert.code).toMatch(/^EIS-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    await h.container.relay.runOnce();
    const ev = await issuedEvents(s.sub);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.type).toBe('certificate.issued');
    expect(ev[0]!.payload.code).toBe(cert.code);
  });

  it('SC-001: 100 repeticiones concurrentes del mismo evento dejan un certificado y un evento', async () => {
    const { s, courseId } = await setup();
    for (let i = 0; i < 100; i++) await publish(completed(s.sub, courseId));
    const consumers = Array.from({ length: 4 }, () => consumer());
    await Promise.all(consumers.map((c) => c.runOnce()));
    await Promise.all(consumers.map((c) => c.runOnce()));
    await Promise.all(consumers.map((c) => c.stop()));
    await run();
    expect(await count()).toBe(1);
    // varias llamadas directas concurrentes al caso de uso
    await Promise.all(
      Array.from({ length: 10 }, () =>
        h.container.deps.issue.execute({
          ...completed(s.sub, courseId),
          completedAt: new Date(),
          requestId: 'x',
        }),
      ),
    );
    expect(await count()).toBe(1);
    await h.container.relay.runOnce();
    expect(await issuedEvents(s.sub)).toHaveLength(1);
  });

  it('si auth o el catálogo no responden, el mensaje se reintenta y se emite al recuperarse', async () => {
    const { s, courseId } = await setup();
    await publish(completed(s.sub, courseId));
    h.users.down = true;
    expect(await run(consumer('a', 0))).toBe(0);
    expect(await count()).toBe(0);
    h.users.down = false;
    h.courses.down = true;
    expect(await run(consumer('b', 0))).toBe(0);
    h.courses.down = false;
    expect(await run(consumer('c', 0))).toBe(1);
    expect(await count()).toBe(1);
  });

  it('curso no publicado o cuenta inexistente: no se emite y no bloquea el grupo; malformados se descartan', async () => {
    const { s, courseId } = await setup();
    await publish(completed(s.sub, randomUUID())); // curso desconocido
    await publish(completed(randomUUID(), courseId)); // cuenta desconocida
    await publish('{no es json');
    await publish({ userId: 5 });
    await publish({ userId: '../../admin', courseId, completedAt: new Date().toISOString() }); // no es UUID
    await publish({ userId: s.sub }, 'otro.evento');
    await publish(completed(s.sub, courseId));
    expect(await run()).toBe(7);
    expect(await count()).toBe(1);
  });

  it('un estudiante distinto recibe su propio certificado para el mismo curso', async () => {
    const { s, courseId } = await setup();
    const other = await h.student('Luis Mamani');
    h.users.add(other.sub, 'Luis Mamani');
    await publish(completed(s.sub, courseId));
    await publish(completed(other.sub, courseId));
    await run();
    expect(await count()).toBe(2);
  });
});

describe('GET /certificates/verify/{code} (US2)', () => {
  async function issue() {
    const ctx = await setup();
    await publish(completed(ctx.s.sub, ctx.courseId));
    await run();
    const code = (await request(h.app).get('/certificates/me').set(as(ctx.s))).body.items[0]
      .code as string;
    return { ...ctx, code };
  }

  it('es pública y devuelve solo los datos del certificado', async () => {
    const { code } = await issue();
    const res = await request(h.app).get(`/certificates/verify/${code}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      valid: true,
      code,
      studentName: 'Ana Quispe Huamán',
      courseTitle: 'Algoritmos y estructuras de datos',
      teacherName: 'Dr. José Pérez',
    });
    expect(res.body.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(res.body).sort()).toEqual([
      'code',
      'completedAt',
      'contentHash',
      'courseTitle',
      'issuedAt',
      'studentName',
      'teacherName',
      'valid',
    ]);
    expect(res.headers['cache-control']).toContain('public');
  });

  it('normaliza mayúsculas, espacios y guiones omitidos', async () => {
    const { code } = await issue();
    for (const variant of [
      code.toLowerCase(),
      code.replace(/-/g, ''),
      ` ${code} `.replace(/ /g, '%20'),
    ]) {
      expect((await request(h.app).get(`/certificates/verify/${variant}`)).status, variant).toBe(
        200,
      );
    }
  });

  it('código inexistente o mal formado: 404 con el mismo mensaje, sin caché', async () => {
    const a = await request(h.app).get('/certificates/verify/EIS-AAAA-AAAA-AAAA');
    const b = await request(h.app).get('/certificates/verify/cualquier-cosa');
    expect(a.status).toBe(404);
    expect(b.status).toBe(404);
    expect(a.body.error.message).toBe(b.body.error.message);
    expect(a.headers['cache-control'] ?? '').not.toContain('public');
  });

  it('si los datos almacenados se alteran, valid es false', async () => {
    const { code } = await issue();
    await h.db.$executeRawUnsafe(
      `UPDATE certificate.certificates SET user_name = 'Otra Persona' WHERE code = '${code}'`,
    );
    const res = await request(h.app).get(`/certificates/verify/${code}`);
    expect(res.body.valid).toBe(false);
  });
});

describe('lista y descarga (US3)', () => {
  it('solo el dueño descarga un PDF válido; otro usuario recibe 404', async () => {
    const { s, courseId } = await setup();
    await publish(completed(s.sub, courseId));
    await run();
    const code = (await request(h.app).get('/certificates/me').set(as(s))).body.items[0]
      .code as string;
    const pdf = await request(h.app)
      .get(`/certificates/${code}/pdf`)
      .set(as(s))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toContain(`certificado-${code}.pdf`);
    expect(pdf.headers['cache-control']).toBe('private, no-store');
    const doc = await PDFDocument.load(pdf.body as Buffer);
    expect(doc.getTitle()).toBe(`Certificado ${code}`);
    const stranger = await h.student();
    expect((await request(h.app).get(`/certificates/${code}/pdf`).set(as(stranger))).status).toBe(
      404,
    );
    expect((await request(h.app).get('/certificates/me').set(as(stranger))).body.items).toEqual([]);
    expect((await request(h.app).get(`/certificates/${code}/pdf`)).status).toBe(401);
    expect(
      (
        await request(h.app)
          .get(`/certificates/${code}/pdf`)
          .set(as(await h.teacher()))
      ).status,
    ).toBe(403);
    expect(
      (await request(h.app).get('/certificates/EIS-AAAA-AAAA-AAAA/pdf').set(as(s))).status,
    ).toBe(404);
    expect((await request(h.app).get('/certificates/me')).status).toBe(401);
  });
});

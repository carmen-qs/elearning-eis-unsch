import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { STREAMS } from '../../src/domain/planner.js';
import { DEAD_STREAM, StreamConsumer } from '../../src/infrastructure/redis/stream-consumer.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
}, 240_000);
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
});

const noLogs = { info() {}, warn() {}, error() {} };
const consumer = (name = `c-${randomUUID().slice(0, 4)}`) =>
  new StreamConsumer({
    redis: h.redis.duplicate(),
    process: h.container.deps.process,
    logger: noLogs,
    consumerName: name,
    claimIdleMs: 1,
  });
async function run(c = consumer()) {
  const n = await c.runOnce();
  await c.stop();
  return n;
}
const add = (stream: string, fields: Record<string, string>) =>
  h.redis.xadd(stream, '*', ...Object.entries(fields).flat());
const event = (type: string, payload: object) => ({
  type,
  occurredAt: '2026-12-01T10:00:00.000Z',
  requestId: 'r',
  payload: JSON.stringify(payload),
});
const verifyMsg = (requestId = `req-${randomUUID()}`) => ({
  type: 'verify_email',
  to: 'ana@unsch.edu.pe',
  name: 'Ana Quispe',
  link: 'https://eis.test/verificar?token=TOKENSECRETO',
  expiresAt: '2026-12-02T10:00:00.000Z',
  requestId,
  locale: 'es',
});
const U = randomUUID();

describe('GET /health', () => {
  it('comprueba Postgres y Redis', async () => {
    expect((await request(h.app).get('/health')).body).toEqual({
      status: 'ok',
      service: 'notification-worker',
    });
    expect((await request(h.app).get('/otra')).status).toBe(404);
  });
});

describe('correos de cuenta con SMTP real (US1)', () => {
  it('verificación y recuperación llegan a Mailpit en español, con el enlace y el nombre escapado', async () => {
    await add(STREAMS.email, { ...verifyMsg(), name: 'Ana <b>Quispe</b>' });
    await add(STREAMS.email, {
      ...verifyMsg(),
      type: 'reset_password',
      link: 'https://eis.test/restablecer?token=ABC',
    });
    expect(await run()).toBe(2);
    const mails = await h.mailpit.messages();
    expect(mails).toHaveLength(2);
    const verify = mails.find((m) => m.subject.includes('Verifica'))!;
    expect(verify.to).toEqual(['ana@unsch.edu.pe']);
    expect(verify.text).toContain('https://eis.test/verificar?token=TOKENSECRETO');
    expect(verify.html).toContain('Ana &lt;b&gt;Quispe&lt;/b&gt;');
    expect(verify.html).not.toContain('<b>Quispe</b>');
    expect(mails.find((m) => m.subject.includes('contraseña'))).toBeDefined();
  });

  it('SC-002: 100 repeticiones del mismo mensaje, con tres consumidores en paralelo, envían un solo correo', async () => {
    const same = verifyMsg('req-fijo');
    for (let i = 0; i < 100; i++) await add(STREAMS.email, same);
    const cs = [consumer(), consumer(), consumer()];
    await Promise.all(cs.map((c) => c.runOnce()));
    await Promise.all(cs.map((c) => c.runOnce()));
    await Promise.all(cs.map((c) => c.stop()));
    expect(await h.mailpit.messages()).toHaveLength(1);
  });

  it('si el SMTP falla se reintenta y llega una vez; sin pérdidas', async () => {
    await add(STREAMS.email, verifyMsg());
    h.sender.failures = 2;
    expect(await run(consumer('a'))).toBe(0); // 1.er intento falla, queda pendiente
    expect(await run(consumer('b'))).toBe(0); // 2.º falla
    expect(await run(consumer('c'))).toBe(1); // 3.º envía
    expect(await h.mailpit.messages()).toHaveLength(1);
    expect(h.sender.attempts).toBe(3);
  });

  it('SC-003/SC-005: agotados los intentos va a notifications:dead sin enlaces ni correos', async () => {
    await add(STREAMS.email, verifyMsg());
    h.sender.failures = 99;
    for (let i = 0; i < 3; i++) await run(consumer(`d${i}`));
    expect(await h.mailpit.messages()).toHaveLength(0);
    const dead = await h.redis.xrange(DEAD_STREAM, '-', '+');
    expect(dead).toHaveLength(1);
    const flat = JSON.stringify(dead);
    expect(flat).toContain('verify_email');
    expect(flat).not.toContain('TOKENSECRETO');
    expect(flat).not.toContain('ana@unsch.edu.pe');
    // y el grupo no queda atascado
    h.sender.failures = 0;
    expect(await run()).toBe(0);
    const pending = (await h.redis.xpending(STREAMS.email, 'notification-worker')) as [
      number,
      ...unknown[],
    ];
    expect(pending[0]).toBe(0);
  });

  it('mensajes malformados se descartan y no bloquean', async () => {
    await add(STREAMS.email, {
      type: 'verify_email',
      to: 'sin-arroba',
      name: 'A',
      link: 'l',
      expiresAt: 'x',
      requestId: 'r',
    });
    await add(STREAMS.email, verifyMsg());
    expect(await run()).toBe(2);
    expect(await h.mailpit.messages()).toHaveLength(1);
  });
});

describe('compra, certificado y decisión (US2)', () => {
  it('cada evento notifica a quien corresponde con el contenido correcto', async () => {
    const teacher = randomUUID();
    h.contacts.map.set(U, { name: 'Luis Mamani', email: 'luis@unsch.edu.pe' });
    h.contacts.map.set(teacher, { name: 'Dra. Rojas', email: 'rojas@unsch.edu.pe' });
    h.titles.map.set('algoritmos', 'Algoritmos y estructuras de datos');
    const course = randomUUID();
    await add(
      STREAMS.purchase,
      event('payment.confirmed', {
        paymentId: randomUUID(),
        userId: U,
        courseSlug: 'algoritmos',
        amountCents: 9950,
        currency: 'PEN',
        paidAt: '2026-12-01T09:00:00Z',
      }),
    );
    await add(
      STREAMS.certificate,
      event('certificate.issued', {
        code: 'EIS-AAAA-BBBB-CCCC',
        userId: U,
        courseId: course,
        courseTitle: 'Algoritmos y estructuras de datos',
        issuedAt: '2026-12-01T10:00:00Z',
      }),
    );
    const base = {
      courseId: course,
      slug: 'algoritmos',
      title: 'Algoritmos y estructuras de datos',
      teacherId: teacher,
    };
    await add(STREAMS.catalog, event('course.published', base));
    await add(STREAMS.catalog, event('course.change_approved', base));
    await add(
      STREAMS.catalog,
      event('course.rejected', { ...base, kind: 'initial', reason: 'Falta el temario <completo>' }),
    );
    await add(STREAMS.catalog, event('course.reviewed', base)); // se ignora
    expect(await run()).toBe(6);
    const mails = await h.mailpit.messages();
    expect(mails).toHaveLength(5);
    const bySubject = (s: string) => mails.find((m) => m.subject.includes(s))!;
    expect(bySubject('Compra confirmada').to).toEqual(['luis@unsch.edu.pe']);
    expect(bySubject('Compra confirmada').subject).toContain('Algoritmos y estructuras de datos');
    expect(bySubject('Compra confirmada').text).toContain('S/ 99.50');
    expect(bySubject('certificado').text).toContain('EIS-AAAA-BBBB-CCCC');
    expect(bySubject('certificado').text).toContain(
      'https://eis.test/verificar/EIS-AAAA-BBBB-CCCC',
    );
    expect(bySubject('fue autorizado').to).toEqual(['rojas@unsch.edu.pe']);
    expect(bySubject('Cambio autorizado').to).toEqual(['rojas@unsch.edu.pe']);
    const rejected = bySubject('Decisión sobre tu curso');
    expect(rejected.text).toContain('Falta el temario <completo>');
    expect(rejected.html).toContain('Falta el temario &lt;completo&gt;');
  });

  it('spec 018: la copia del reclamo llega una vez al correo que dejó el consumidor (sin cuenta)', async () => {
    const e = event('complaint.filed', {
      complaintId: randomUUID(),
      number: '000003-2026',
      kind: 'reclamo',
      email: 'consumidor@example.com',
      name: 'Rosa Huamán',
      filedAt: '2026-12-11T15:00:00.000Z',
      responseDueOn: '2027-01-01',
      document: 'DNI 12345678',
      goodKind: 'service',
      description: 'Introducción a SQL',
      amountCents: 4900,
      detail: 'No puedo ver la segunda clase.',
      request: 'Que la habiliten.',
    });
    await add(STREAMS.purchase, e);
    await add(STREAMS.purchase, e);
    await run();
    const mails = await h.mailpit.messages();
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toEqual(['consumidor@example.com']);
    expect(mails[0]!.subject).toBe('Copia de tu reclamo N.° 000003-2026');
    expect(mails[0]!.text).toContain('Que la habiliten.');
  });

  it('un evento republicado por el outbox (mismo contenido) no duplica el correo', async () => {
    const teacher = randomUUID();
    h.contacts.map.set(teacher, { name: 'Dra. Rojas', email: 'rojas@unsch.edu.pe' });
    const e = event('course.rejected', {
      courseId: randomUUID(),
      slug: 's',
      title: 'T',
      teacherId: teacher,
      kind: 'initial',
      reason: 'No cumple',
    });
    await add(STREAMS.catalog, e);
    await add(STREAMS.catalog, e);
    await run();
    expect(await h.mailpit.messages()).toHaveLength(1);
  });

  it('cuenta inexistente: se omite; auth caído: se reintenta y luego se envía', async () => {
    const paymentId = randomUUID();
    await add(
      STREAMS.purchase,
      event('payment.confirmed', {
        paymentId,
        userId: randomUUID(),
        courseSlug: 'x',
        amountCents: 100,
        currency: 'PEN',
        paidAt: '2026-12-01T09:00:00Z',
      }),
    );
    expect(await run()).toBe(1);
    expect(await h.mailpit.messages()).toHaveLength(0);
    h.contacts.map.set(U, { name: 'Luis', email: 'luis@unsch.edu.pe' });
    h.contacts.down = true;
    await add(
      STREAMS.purchase,
      event('payment.confirmed', {
        paymentId: randomUUID(),
        userId: U,
        courseSlug: 'x',
        amountCents: 100,
        currency: 'PEN',
        paidAt: '2026-12-01T09:00:00Z',
      }),
    );
    expect(await run(consumer('a'))).toBe(0);
    h.contacts.down = false;
    expect(await run(consumer('b'))).toBe(1);
    expect(await h.mailpit.messages()).toHaveLength(1);
  });
});

describe('aviso de cierre próximo (US3)', () => {
  const day = 86_400_000;
  async function free(courseSlug: string, inDays: number, userId = U) {
    const enrollmentId = randomUUID();
    await add(
      STREAMS.purchase,
      event('enrollment.created', {
        enrollmentId,
        userId,
        courseId: randomUUID(),
        courseSlug,
        type: 'FREE',
        expiresAt: new Date(Date.now() + inDays * day).toISOString(),
      }),
    );
    return enrollmentId;
  }
  it('avisa a quien vence en ≤ 3 días, una sola vez; no a los que faltan más, ya vencidos o de pago', async () => {
    h.contacts.map.set(U, { name: 'Luis', email: 'luis@unsch.edu.pe' });
    h.titles.map.set('pronto', 'Curso que cierra pronto');
    await free('pronto', 2);
    await free('lejano', 20);
    await free('vencido', -1);
    await add(
      STREAMS.purchase,
      event('enrollment.created', {
        enrollmentId: randomUUID(),
        userId: U,
        courseId: randomUUID(),
        courseSlug: 'pago',
        type: 'PAID',
        expiresAt: null,
      }),
    );
    await run();
    expect(await h.container.deps.expiry.execute()).toEqual({ sent: 1, failed: 0 });
    expect(await h.container.deps.expiry.execute()).toEqual({ sent: 0, failed: 0 });
    const mails = await h.mailpit.messages();
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toContain('Curso que cierra pronto');
    expect(mails[0]!.subject).toContain('está por cerrar');
  });

  it('varias instancias ejecutando el trabajo a la vez no duplican avisos', async () => {
    for (let i = 0; i < 8; i++) {
      const u = randomUUID();
      h.contacts.map.set(u, { name: `Estudiante ${i}`, email: `e${i}@unsch.edu.pe` });
      await free('intro', 1, u);
    }
    await run();
    const rs = await Promise.all([
      h.container.deps.expiry.execute(),
      h.container.deps.expiry.execute(),
      h.container.deps.expiry.execute(),
    ]);
    expect(rs.reduce((a, r) => a + r.sent, 0)).toBe(8);
    expect(await h.mailpit.messages()).toHaveLength(8);
  });

  it('si el envío falla, el aviso se reintenta en la siguiente pasada', async () => {
    h.contacts.map.set(U, { name: 'Luis', email: 'luis@unsch.edu.pe' });
    await free('intro', 1);
    await run();
    h.sender.failures = 1;
    expect(await h.container.deps.expiry.execute()).toEqual({ sent: 0, failed: 1 });
    expect(await h.container.deps.expiry.execute()).toEqual({ sent: 1, failed: 0 });
    expect(await h.mailpit.messages()).toHaveLength(1);
  });
});

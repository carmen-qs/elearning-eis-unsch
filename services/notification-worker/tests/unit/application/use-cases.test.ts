import { describe, expect, it } from 'vitest';
import { DirectoryUnavailableError } from '../../../src/application/ports/index.js';
import { STREAMS } from '../../../src/domain/planner.js';
import { logs, setup } from '../../support/fakes.js';

const U = '11111111-1111-4111-8111-111111111111';
const C = '22222222-2222-4222-8222-222222222222';
const verify = (requestId = 'req-1') => ({
  type: 'verify_email',
  to: 'ana@unsch.edu.pe',
  name: 'Ana',
  link: 'https://eis.test/verificar?token=SECRETO123',
  expiresAt: '2026-12-02T10:00:00.000Z',
  requestId,
  locale: 'es',
});
const purchase = (paymentId = C) => ({
  type: 'payment.confirmed',
  occurredAt: '2026-12-01T10:00:00Z',
  payload: JSON.stringify({
    paymentId,
    userId: U,
    courseSlug: 'algoritmos',
    amountCents: 9900,
    currency: 'PEN',
    paidAt: '2026-12-01T09:00:00Z',
  }),
});

describe('envío único y reintentos', () => {
  it('envía un correo de verificación en español y lo confirma; repetirlo no reenvía', async () => {
    const s = setup();
    expect(await s.process.execute(STREAMS.email, '1-0', verify())).toBe('ack');
    expect(await s.process.execute(STREAMS.email, '2-0', verify())).toBe('ack');
    expect(s.sender.sent).toHaveLength(1);
    expect(s.sender.sent[0]).toMatchObject({
      to: 'ana@unsch.edu.pe',
      subject: expect.stringContaining('Verifica tu correo'),
    });
    expect(s.sender.sent[0]!.text).toContain('SECRETO123'); // el enlace va en el correo…
    // …pero nunca en los logs
    expect(JSON.stringify(logs)).not.toContain('SECRETO123');
    expect(JSON.stringify(logs)).not.toContain('ana@unsch.edu.pe');
  });

  it('resuelve el correo por userId y el título del curso; cuenta inexistente se omite', async () => {
    const s = setup();
    s.contacts.map.set(U, { name: 'Luis', email: 'luis@unsch.edu.pe' });
    s.titles.map.set('algoritmos', 'Algoritmos y estructuras');
    expect(await s.process.execute(STREAMS.purchase, '1-0', purchase())).toBe('ack');
    expect(s.sender.sent[0]).toMatchObject({
      to: 'luis@unsch.edu.pe',
      subject: 'Compra confirmada: Algoritmos y estructuras',
    });
    expect(s.sender.sent[0]!.text).toContain('S/ 99.00');
    const s2 = setup();
    expect(await s2.process.execute(STREAMS.purchase, '1-0', purchase())).toBe('ack');
    expect(s2.sender.sent).toHaveLength(0);
    expect([...s2.sentLog.rows.values()][0]!.status).toBe('SKIPPED');
  });

  it('si el SMTP o auth fallan: reintenta, libera el reclamo y, al recuperarse, envía una vez', async () => {
    const s = setup();
    s.contacts.map.set(U, { name: 'Luis', email: 'luis@unsch.edu.pe' });
    s.sender.failWith = new Error('SMTP caído');
    expect(await s.process.execute(STREAMS.purchase, '1-0', purchase())).toBe('retry');
    s.sender.failWith = undefined;
    s.contacts.down = true;
    expect(await s.process.execute(STREAMS.purchase, '1-0', purchase())).toBe('retry');
    s.contacts.down = false;
    expect(await s.process.execute(STREAMS.purchase, '1-0', purchase())).toBe('ack');
    expect(s.sender.sent).toHaveLength(1);
    expect(s.attempts.counts.size).toBe(0);
  });

  it('tras 3 intentos (maxAttempts) pasa a la cola de fallidos sin enlaces ni correos y se confirma', async () => {
    const s = setup();
    s.sender.failWith = new Error('SMTP caído: https://eis.test/verificar?token=SECRETO123');
    const outcomes = [];
    for (let i = 0; i < 3; i++)
      outcomes.push(await s.process.execute(STREAMS.email, '9-0', verify('req-x')));
    expect(outcomes).toEqual(['retry', 'retry', 'ack']);
    expect(s.dead.entries).toHaveLength(1);
    expect(s.dead.entries[0]).toMatchObject({
      stream: STREAMS.email,
      id: '9-0',
      type: 'verify_email',
      attempts: 3,
    });
    const dump = JSON.stringify(s.dead.entries) + JSON.stringify(logs);
    expect(dump).not.toContain('SECRETO123');
    expect(dump).not.toContain('ana@unsch.edu.pe');
  });

  it('descarta lo malformado sin reintentar', async () => {
    const s = setup();
    expect(
      await s.process.execute(STREAMS.purchase, '1-0', {
        type: 'payment.confirmed',
        occurredAt: 'x',
        payload: '{no',
      }),
    ).toBe('ack');
    expect(s.dead.entries).toHaveLength(0);
    expect(s.sender.sent).toHaveLength(0);
  });

  it('un envío a medias (SENDING viejo) se puede reclamar de nuevo; uno reciente no', async () => {
    const s = setup();
    s.contacts.map.set(U, { name: 'Luis', email: 'luis@unsch.edu.pe' });
    const n = {
      dedupeKey: `payment:${C}`,
      kind: 'purchase_confirmed' as const,
      recipient: { userId: U },
      vars: {
        courseSlug: 'x',
        amountCents: '100',
        currency: 'PEN',
        paidAt: '2026-12-01T09:00:00Z',
      },
    };
    expect(await s.sentLog.claim(n, s.clock.now())).toBe('claimed');
    expect(await s.send.execute(n)).toBe('duplicate');
    s.clock.current = new Date(s.clock.current.getTime() + 6 * 60_000);
    expect(await s.send.execute(n)).toBe('sent');
  });
});

describe('aviso de cierre próximo', () => {
  const reg = (s: ReturnType<typeof setup>, id: string, inDays: number) =>
    s.process.execute(STREAMS.purchase, `${id}-0`, {
      type: 'enrollment.created',
      occurredAt: 'x',
      payload: JSON.stringify({
        enrollmentId: id,
        userId: U,
        courseId: C,
        courseSlug: 'intro',
        type: 'FREE',
        expiresAt: new Date(s.clock.now().getTime() + inDays * 86_400_000).toISOString(),
      }),
    });
  it('avisa a quien vence en ≤ 3 días, una sola vez; no a quienes faltan más ni a los ya vencidos', async () => {
    const s = setup();
    s.contacts.map.set(U, { name: 'Luis', email: 'luis@unsch.edu.pe' });
    s.titles.map.set('intro', 'Introducción');
    await reg(s, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 2.5);
    await reg(s, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 10);
    await reg(s, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', -1);
    expect(await s.expiry.execute()).toEqual({ sent: 1, failed: 0 });
    expect(s.sender.sent[0]!.subject).toContain('Introducción');
    expect(await s.expiry.execute()).toEqual({ sent: 0, failed: 0 });
    // se acerca el segundo
    s.clock.current = new Date(s.clock.current.getTime() + 8 * 86_400_000);
    expect(await s.expiry.execute()).toEqual({ sent: 1, failed: 0 });
    expect(s.sender.sent).toHaveLength(2);
  });
  it('si el envío falla se reintenta en la siguiente pasada', async () => {
    const s = setup();
    s.contacts.map.set(U, { name: 'Luis', email: 'luis@unsch.edu.pe' });
    await reg(s, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 1);
    s.sender.failWith = new DirectoryUnavailableError('smtp');
    expect(await s.expiry.execute()).toEqual({ sent: 0, failed: 1 });
    s.sender.failWith = undefined;
    expect(await s.expiry.execute()).toEqual({ sent: 1, failed: 0 });
  });
});

import { describe, expect, it } from 'vitest';
import {
  FileComplaintUseCase,
  ListComplaintsUseCase,
} from '../../../src/application/use-cases/complaints.js';
import { DomainError } from '../../../src/domain/errors.js';
import { FakeClock, MemoryRateLimiter, MemoryStore } from '../../support/fakes.js';

// Spec 018 (US2, US3).

const body = () => ({
  consumer: {
    name: 'Ana Quispe',
    docType: 'DNI' as const,
    docNumber: '12345678',
    address: 'Jr. Lima 123, Ayacucho',
    phone: '966123456',
    email: 'ana@example.com',
    isMinor: false,
  },
  good: { kind: 'service' as const, amountCents: 4900, description: 'Introducción a SQL' },
  kind: 'reclamo' as const,
  detail: 'No puedo ver la segunda clase desde hace tres días.',
  request: 'Que la habiliten.',
  accepted: true,
});
function setup(limit = 100) {
  const store = new MemoryStore();
  const clock = new FakeClock();
  const rateLimiter = new MemoryRateLimiter(limit);
  let kicks = 0;
  const file = new FileComplaintUseCase({
    uow: store,
    clock,
    rateLimiter,
    kick: () => {
      kicks++;
    },
  });
  return { store, clock, rateLimiter, file, kicks: () => kicks };
}
const code = async (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof DomainError ? e.code : 'other'),
  );

describe('FileComplaintUseCase', () => {
  it('guarda con correlativo del año, plazo, evento con la copia y avisa al relé', async () => {
    const s = setup();
    const first = await s.file.execute({
      input: body(),
      ip: '1.1.1.1',
      userId: null,
      requestId: 'r1',
    });
    const second = await s.file.execute({
      input: body(),
      ip: '1.1.1.1',
      userId: 'u',
      requestId: 'r2',
    });
    const year = Number(first.number.slice(-4));
    expect(first.number).toBe(`000001-${year}`);
    expect(second.number).toBe(`000002-${year}`);
    expect(first.responseDueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(s.store.complaints).toHaveLength(2);
    const ev = s.store.events.filter((e) => e.type === 'complaint.filed');
    expect(ev).toHaveLength(2);
    expect(ev[0]!.payload).toMatchObject({
      complaintId: first.id,
      number: first.number,
      email: 'ana@example.com',
      name: 'Ana Quispe',
      kind: 'reclamo',
    });
    expect(s.kicks()).toBe(2);
  });

  it('datos inválidos no consumen número', async () => {
    const s = setup();
    expect(
      await code(
        s.file.execute({
          input: { ...body(), detail: 'x' },
          ip: '1.1.1.1',
          userId: null,
          requestId: 'r',
        }),
      ),
    ).toBe('VALIDATION_ERROR');
    const ok = await s.file.execute({ input: body(), ip: '1.1.1.1', userId: null, requestId: 'r' });
    expect(ok.number.startsWith('000001-')).toBe(true);
  });

  it('límite de envíos por IP', async () => {
    const s = setup(1);
    await s.file.execute({ input: body(), ip: '2.2.2.2', userId: null, requestId: 'a' });
    expect(
      await code(s.file.execute({ input: body(), ip: '2.2.2.2', userId: null, requestId: 'b' })),
    ).toBe('RATE_LIMITED');
  });
});

describe('ListComplaintsUseCase', () => {
  it('lista para la Dirección, más reciente primero', async () => {
    const s = setup();
    for (const r of ['a', 'b', 'c'])
      await s.file.execute({ input: body(), ip: '1', userId: null, requestId: r });
    const list = new ListComplaintsUseCase({ reader: s.store });
    const p1 = await list.execute(null, 2);
    expect(p1.items.map((i) => i.number.slice(0, 6))).toEqual(['000003', '000002']);
    const p2 = await list.execute(p1.nextCursor, 2);
    expect(p2.items.map((i) => i.number.slice(0, 6))).toEqual(['000001']);
    expect(p2.nextCursor).toBeNull();
    expect(p1.items[0]).toMatchObject({ consumer: { email: 'ana@example.com' }, kind: 'reclamo' });
  });
});

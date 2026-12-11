import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import {
  EnrollFreeUseCase,
  ExpireFreeEnrollmentsUseCase,
} from '../../../src/application/use-cases/enroll-free.js';
import { FakeClock, MemoryCourses, MemoryStore, silentLogger } from '../../support/fakes.js';

const USER = '11111111-1111-4111-8111-111111111111';
const h = (n: number) => 3_600_000 * n;

function setup() {
  const store = new MemoryStore();
  const courses = new MemoryCourses();
  const clock = new FakeClock();
  const enroll = new EnrollFreeUseCase({ uow: store, courses, clock });
  const expire = new ExpireFreeEnrollmentsUseCase({ uow: store, clock, logger: silentLogger });
  const free = courses.add({
    slug: 'intro',
    modality: 'free_limited',
    priceCents: null,
    accessWindow: {
      start: new Date(clock.current.getTime() - h(24)),
      end: new Date(clock.current.getTime() + h(48)),
    },
  });
  return { store, courses, clock, enroll, expire, free };
}
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof DomainError ? e.code : 'other';
  }
};

describe('EnrollFreeUseCase', () => {
  it('spec 017 (FR-026): un curso gratuito «Próximamente» no admite inscripción', async () => {
    const s = setup();
    s.courses.courses.set('intro', { ...s.free, available: false });
    expect(
      await code(s.enroll.execute({ userId: USER, courseSlug: 'intro', requestId: 'r' })),
    ).toBe('COURSE_NOT_AVAILABLE');
    expect(s.store.enrollments.size).toBe(0);
  });

  it('inscribe con vencimiento al fin de la ventana y publica el evento', async () => {
    const s = setup();
    const r = await s.enroll.execute({ userId: USER, courseSlug: 'intro', requestId: 'r' });
    expect(r.created).toBe(true);
    expect(r.enrollment.type).toBe('FREE');
    expect(r.enrollment.expiresAt).toBe(s.free.accessWindow!.end.toISOString());
    expect(r.enrollment.hasAccess).toBe(true);
    expect(s.store.events.map((e) => e.type)).toEqual(['enrollment.created']);
  });

  it('repetir devuelve la inscripción existente sin duplicar', async () => {
    const s = setup();
    await s.enroll.execute({ userId: USER, courseSlug: 'intro', requestId: 'r' });
    const again = await s.enroll.execute({ userId: USER, courseSlug: 'intro', requestId: 'r' });
    expect(again.created).toBe(false);
    expect(s.store.enrollments.size).toBe(1);
    expect(s.store.events).toHaveLength(1);
  });

  it('rechaza ventana no iniciada, cerrada, curso de pago y curso inexistente', async () => {
    const s = setup();
    s.courses.add({
      slug: 'pronto',
      modality: 'free_limited',
      priceCents: null,
      accessWindow: {
        start: new Date(s.clock.current.getTime() + h(1)),
        end: new Date(s.clock.current.getTime() + h(9)),
      },
    });
    s.courses.add({
      slug: 'cerrado',
      modality: 'free_limited',
      priceCents: null,
      accessWindow: {
        start: new Date(s.clock.current.getTime() - h(9)),
        end: new Date(s.clock.current.getTime() - h(1)),
      },
    });
    s.courses.add({ slug: 'pago' });
    expect(
      await code(s.enroll.execute({ userId: USER, courseSlug: 'pronto', requestId: 'r' })),
    ).toBe('ACCESS_WINDOW_NOT_STARTED');
    expect(
      await code(s.enroll.execute({ userId: USER, courseSlug: 'cerrado', requestId: 'r' })),
    ).toBe('ACCESS_WINDOW_CLOSED');
    expect(await code(s.enroll.execute({ userId: USER, courseSlug: 'pago', requestId: 'r' }))).toBe(
      'COURSE_NOT_FREE',
    );
    expect(await code(s.enroll.execute({ userId: USER, courseSlug: 'nada', requestId: 'r' }))).toBe(
      'NOT_FOUND',
    );
  });

  it('quien perdió el acceso no se reinscribe (DA-004) y la inscripción vencida no da acceso', async () => {
    const s = setup();
    await s.enroll.execute({ userId: USER, courseSlug: 'intro', requestId: 'r' });
    s.clock.advance(h(49));
    const again = await s.enroll.execute({ userId: USER, courseSlug: 'intro', requestId: 'r' });
    expect(again.created).toBe(false);
    expect(again.enrollment.hasAccess).toBe(false);
  });
});

describe('ExpireFreeEnrollmentsUseCase', () => {
  it('publica enrollment.expired una sola vez', async () => {
    const s = setup();
    await s.enroll.execute({ userId: USER, courseSlug: 'intro', requestId: 'r' });
    expect(await s.expire.execute()).toBe(0);
    s.clock.advance(h(49));
    expect(await s.expire.execute()).toBe(1);
    expect(await s.expire.execute()).toBe(0);
    expect(s.store.events.filter((e) => e.type === 'enrollment.expired')).toHaveLength(1);
  });
});

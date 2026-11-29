import { describe, expect, it } from 'vitest';
import type { QuestionStats } from '../../../src/application/ports/index.js';
import { FrequentQuestionsUseCase } from '../../../src/application/use-cases/frequent-questions.js';
import { FakeClock } from '../../support/fakes.js';

const TEACHER = '11111111-1111-4111-8111-111111111111';
const COURSE = '22222222-2222-4222-8222-222222222222';

function setup(owner: string | null = TEACHER) {
  const calls: Array<{ courseId?: string; since: Date; limit: number }> = [];
  const stats: QuestionStats = {
    frequent: async (i) => {
      calls.push(i);
      return [
        {
          lessonId: '33333333-3333-4333-8333-333333333333',
          question: 'duda',
          count: 3,
          students: 2,
        },
      ];
    },
  };
  const clock = new FakeClock();
  return {
    calls,
    clock,
    uc: new FrequentQuestionsUseCase({ stats, owners: { teacherOf: async () => owner }, clock }),
  };
}

describe('FrequentQuestionsUseCase', () => {
  it('el docente dueño recibe las frecuentes de su curso de los últimos 30 días', async () => {
    const s = setup();
    const r = await s.uc.forCourse({ userId: TEACHER, role: 'teacher', courseId: COURSE });
    expect(r).toMatchObject({ windowDays: 30, items: [{ question: 'duda', students: 2 }] });
    expect(s.calls[0]).toMatchObject({ courseId: COURSE, limit: 10 });
    expect(s.clock.now().getTime() - s.calls[0]!.since.getTime()).toBe(30 * 86_400_000);
  });
  it('un docente ajeno o un curso inexistente dan NOT_FOUND; la Dirección ve cualquiera', async () => {
    await expect(
      setup().uc.forCourse({ userId: 'otro', role: 'teacher', courseId: COURSE }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      setup(null).uc.forCourse({ userId: TEACHER, role: 'teacher', courseId: COURSE }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(
      (await setup().uc.forCourse({ userId: 'dir', role: 'director', courseId: COURSE })).items,
    ).toHaveLength(1);
  });
  it('toda la plataforma no filtra por curso', async () => {
    const s = setup();
    await s.uc.forAll();
    expect(s.calls[0]).not.toHaveProperty('courseId');
  });
});

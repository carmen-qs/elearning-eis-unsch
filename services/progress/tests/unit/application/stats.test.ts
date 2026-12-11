import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { StatsReader } from '../../../src/application/ports/index.js';
import {
  TeacherCourseStatsUseCase,
  TopCoursesUseCase,
} from '../../../src/application/use-cases/stats.js';
import { FakeClock, MemoryOutlines } from '../../support/fakes.js';

const TEACHER = randomUUID();
function setup() {
  const outlines = new MemoryOutlines();
  const course = outlines.add(3, 75);
  course.teacherId = TEACHER;
  const calls: unknown[] = [];
  const stats: StatsReader = {
    courseStats: async (courseId, lessonIds) => {
      calls.push({ courseId, lessonIds });
      return {
        enrolled: 4,
        learners: 2,
        completedCourse: 1,
        averageProgressPct: 40,
        lessons: [{ lessonId: lessonIds[0] as string, completed: 2, started: 3 }],
      };
    },
    topCourses: async (since, limit) => {
      calls.push({ since, limit });
      return [
        { courseId: course.courseId, learners: 5, enrolled: 8 },
        { courseId: randomUUID(), learners: 1, enrolled: 1 },
      ];
    },
  };
  const deps = { stats, outlines, clock: new FakeClock() };
  return {
    course,
    outlines,
    calls,
    teacher: new TeacherCourseStatsUseCase(deps),
    top: new TopCoursesUseCase(deps),
    clock: deps.clock,
  };
}

describe('TeacherCourseStatsUseCase', () => {
  it('completa con 0 las clases sin actividad y conserva el orden del temario', async () => {
    const s = setup();
    const r = await s.teacher.execute({
      userId: TEACHER,
      role: 'teacher',
      courseId: s.course.courseId,
    });
    expect(r).toMatchObject({
      totalLessons: 3,
      enrolled: 4,
      learners: 2,
      completedCourse: 1,
      averageProgressPct: 40,
    });
    expect(r.lessons.map((l) => [l.position, l.completed, l.started])).toEqual([
      [1, 2, 3],
      [2, 0, 0],
      [3, 0, 0],
    ]);
  });
  it('un docente ajeno o un curso inexistente da NOT_FOUND; la Dirección ve cualquiera', async () => {
    const s = setup();
    await expect(
      s.teacher.execute({ userId: randomUUID(), role: 'teacher', courseId: s.course.courseId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      s.teacher.execute({ userId: TEACHER, role: 'teacher', courseId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(
      (
        await s.teacher.execute({
          userId: randomUUID(),
          role: 'director',
          courseId: s.course.courseId,
        })
      ).enrolled,
    ).toBe(4);
  });
});

describe('tras una transferencia (spec 017, US3, FR-020)', () => {
  it('las estadísticas leen el temario fresco: la docente anterior deja de verlas y la nueva las ve', async () => {
    const s = setup();
    const NEW = randomUUID();
    // La caché aún dice que el curso es de la docente anterior.
    s.outlines.stale.set(s.course.courseId, structuredClone(s.course));
    s.course.teacherId = NEW;
    await expect(
      s.teacher.execute({ userId: TEACHER, role: 'teacher', courseId: s.course.courseId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(
      (await s.teacher.execute({ userId: NEW, role: 'teacher', courseId: s.course.courseId }))
        .enrolled,
    ).toBe(4);
  });
});

describe('TopCoursesUseCase', () => {
  it('usa una ventana de 30 días y rellena título y slug; un curso sin temario queda con título nulo', async () => {
    const s = setup();
    const r = await s.top.execute(5);
    expect(r.windowDays).toBe(30);
    expect(r.items[0]).toMatchObject({
      learners: 5,
      enrolled: 8,
      title: 'Curso de prueba',
      slug: 'curso',
    });
    expect(r.items[1]).toMatchObject({ title: null, slug: null });
    const call = s.calls.find((c) => 'since' in (c as object)) as { since: Date; limit: number };
    expect(s.clock.now().getTime() - call.since.getTime()).toBe(30 * 86_400_000);
    expect(call.limit).toBe(5);
  });
});

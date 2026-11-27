import { beforeEach, describe, expect, it } from 'vitest';
import { replaceSyllabus } from '../../../src/application/use-cases/teacher/replace-syllabus.js';
import { actor, ctx, makeTeacher } from '../../support/teacher-deps.js';
import { FakeStore } from '../../support/fakes/store.js';

let t: ReturnType<typeof makeTeacher>;
beforeEach(() => {
  t = makeTeacher();
});

const lesson = (title: string, durationSeconds = 600, id?: string) => ({
  ...(id ? { id } : {}),
  title,
  durationSeconds,
});
const run = (
  courseId: string,
  sections: Parameters<typeof replaceSyllabus>[1]['sections'],
  version = 1,
) => replaceSyllabus(t.deps, { actor, ...ctx, courseId, version, sections });

describe('replaceSyllabus (FR-010, research R-12)', () => {
  it('guarda el temario en orden, asigna ids nuevos y recalcula la duración y la cantidad de clases', async () => {
    const c = t.store.seedCourse();
    const dto = await run(c.id, [
      { title: 'Introducción', lessons: [lesson('Qué es SQL', 600), lesson('SELECT', 900)] },
      { title: 'Avanzado', lessons: [lesson('JOIN', 1200)] },
    ]);
    expect(dto.sections.map((s) => [s.title, s.position])).toEqual([
      ['Introducción', 1],
      ['Avanzado', 2],
    ]);
    expect(dto.sections[0]!.lessons.map((l) => [l.title, l.position, l.durationSeconds])).toEqual([
      ['Qué es SQL', 1, 600],
      ['SELECT', 2, 900],
    ]);
    expect(dto.sections.every((s) => s.id.startsWith('new-'))).toBe(true);
    expect(dto.durationSeconds).toBe(2700);
    expect(t.store.courses.get(c.id)).toMatchObject({
      lessonCount: 3,
      durationSeconds: 2700,
      version: 2,
    });
    expect(t.store.audit.entries.map((e) => e.action)).toEqual(['course.syllabus_updated']);
  });

  it('conserva los ids informados y reordena secciones y clases', async () => {
    const c = t.store.seedCourse({ sections: FakeStore.syllabus(2, 2) });
    const dto = await run(c.id, [
      {
        id: 'sec-2',
        title: 'Segunda ahora primera',
        lessons: [lesson('Clase 2-2', 600, 'les-2-2'), lesson('Clase 2-1', 600, 'les-2-1')],
      },
      {
        id: 'sec-1',
        title: 'Primera ahora segunda',
        lessons: [lesson('Clase 1-1', 600, 'les-1-1')],
      },
    ]);
    expect(dto.sections.map((s) => s.id)).toEqual(['sec-2', 'sec-1']);
    expect(dto.sections[0]!.lessons.map((l) => l.id)).toEqual(['les-2-2', 'les-2-1']);
    expect(dto.sections[1]!.lessons).toHaveLength(1);
  });

  it('un temario vacío es válido en un borrador (se valida al enviar)', async () => {
    const c = t.store.seedCourse({ sections: FakeStore.syllabus() });
    const dto = await run(c.id, []);
    expect(dto.sections).toEqual([]);
    expect(t.store.courses.get(c.id)).toMatchObject({ lessonCount: 0, durationSeconds: 0 });
  });

  it('un id de sección o de clase ajeno al curso se rechaza', async () => {
    const c = t.store.seedCourse({ sections: FakeStore.syllabus(1, 1) });
    await expect(
      run(c.id, [{ id: 'sec-de-otro-curso', title: 'X', lessons: [] }]),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      run(c.id, [{ id: 'sec-1', title: 'X', lessons: [lesson('Y', 60, 'les-de-otro')] }]),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('un curso publicado se actualiza de inmediato: invalida el listado y el detalle', async () => {
    const c = t.store.seedCourse({ status: 'published', sections: FakeStore.syllabus(1, 1) });
    await run(c.id, [
      {
        id: 'sec-1',
        title: 'Renombrada',
        lessons: [lesson('Clase', 600, 'les-1-1'), lesson('Nueva', 300)],
      },
    ]);
    expect(t.store.outbox.rows).toEqual([
      expect.objectContaining({
        kind: 'cache',
        payload: expect.objectContaining({
          list: true,
          slugs: [c.slug],
          categorySlug: c.category.slug,
        }),
      }),
    ]);
    expect(t.kick).toHaveBeenCalled();
  });

  it('un borrador no encola invalidaciones', async () => {
    const c = t.store.seedCourse();
    await run(c.id, [{ title: 'S', lessons: [lesson('C')] }]);
    expect(t.store.outbox.rows).toHaveLength(0);
  });
});

describe('replaceSyllabus: curso publicado con inscritos (caso límite)', () => {
  const setup = () => {
    const c = t.store.seedCourse({ status: 'published', sections: FakeStore.syllabus(2, 2) });
    t.enrollments.enroll(c.id, 'estudiante-1');
    return c;
  };

  it('no se puede eliminar una clase', async () => {
    const c = setup();
    await expect(
      run(c.id, [
        { id: 'sec-1', title: 'A', lessons: [lesson('x', 600, 'les-1-1')] },
        {
          id: 'sec-2',
          title: 'B',
          lessons: [lesson('y', 600, 'les-2-1'), lesson('z', 600, 'les-2-2')],
        },
      ]),
    ).rejects.toMatchObject({ code: 'SYLLABUS_HAS_ENROLLMENTS' });
  });

  it('no se puede eliminar una sección que tenía clases', async () => {
    const c = setup();
    await expect(
      run(c.id, [
        {
          id: 'sec-1',
          title: 'A',
          lessons: [lesson('x', 600, 'les-1-1'), lesson('y', 600, 'les-1-2')],
        },
      ]),
    ).rejects.toMatchObject({ code: 'SYLLABUS_HAS_ENROLLMENTS' });
  });

  it('sí se pueden agregar clases, renombrar y reordenar', async () => {
    const c = setup();
    const dto = await run(c.id, [
      {
        id: 'sec-2',
        title: 'B renombrada',
        lessons: [lesson('z', 600, 'les-2-2'), lesson('y', 600, 'les-2-1'), lesson('nueva', 100)],
      },
      {
        id: 'sec-1',
        title: 'A',
        lessons: [lesson('x', 600, 'les-1-1'), lesson('w', 600, 'les-1-2')],
      },
    ]);
    expect(dto.sections[0]!.lessons).toHaveLength(3);
  });

  it('sin inscritos sí se puede eliminar contenido de un curso publicado', async () => {
    const c = t.store.seedCourse({ status: 'published', sections: FakeStore.syllabus(2, 2) });
    const dto = await run(c.id, [
      { id: 'sec-1', title: 'A', lessons: [lesson('x', 600, 'les-1-1')] },
    ]);
    expect(dto.sections).toHaveLength(1);
  });

  it('en un borrador no se consulta a las inscripciones', async () => {
    const c = t.store.seedCourse({ sections: FakeStore.syllabus(1, 2) });
    t.enrollments.enroll(c.id, 'x');
    await expect(run(c.id, [])).resolves.toBeDefined();
  });
});

describe('replaceSyllabus: acceso y concurrencia', () => {
  it('en revisión → COURSE_LOCKED', async () => {
    const c = t.store.seedCourse({ status: 'in_review' });
    await expect(run(c.id, [])).rejects.toMatchObject({ code: 'COURSE_LOCKED' });
  });
  it('versión vieja → EDIT_CONFLICT y el temario no cambia', async () => {
    const c = t.store.seedCourse({ version: 2, sections: FakeStore.syllabus() });
    await expect(run(c.id, [], 1)).rejects.toMatchObject({ code: 'EDIT_CONFLICT' });
    expect(t.store.sections.get(c.id)).toHaveLength(1);
  });
  it('curso de otro docente o inexistente → NOT_FOUND', async () => {
    const c = t.store.seedCourse({ teacherId: 'otro' });
    for (const id of [c.id, 'no-existe'])
      await expect(run(id, [])).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

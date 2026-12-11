import { beforeEach, describe, expect, it } from 'vitest';
import type { TeacherProfile } from '../../../src/application/ports/teacher-directory.js';
import { transferCourse } from '../../../src/application/use-cases/director/transfer-course.js';
import { DomainError } from '../../../src/domain/errors.js';
import { directorId, makeDirector } from '../../support/director-deps.js';

// Spec 017 (US3, R-06): la Dirección transfiere un curso a otro docente conservando todo.

const NEW_ID = '11111111-1111-4111-8111-111111111111';
const profiles = new Map<string, TeacherProfile>();
let down = false;
const teachers = {
  profile: async (id: string) => {
    if (down) throw new DomainError('AUTH_UNAVAILABLE', 'auth no responde');
    return profiles.get(id) ?? null;
  },
};
let d: ReturnType<typeof makeDirector>;
beforeEach(() => {
  profiles.clear();
  down = false;
  profiles.set(NEW_ID, { id: NEW_ID, name: 'Luis Huamán', role: 'teacher' });
  profiles.set('alumno-1', { id: 'alumno-1', name: 'Ana', role: 'student' });
  d = makeDirector({ teachers });
});

const transfer = (courseId: string, teacherId = NEW_ID) =>
  transferCourse(d.deps, { directorId, courseId, teacherId, requestId: 'req-7' });
const published = () =>
  d.store.seedCourse({
    status: 'published',
    publishedAt: new Date('2026-11-01T00:00:00Z'),
    teacherId: 'docente-1',
    teacherName: 'Rosa Tineo',
  });

describe('transferCourse', () => {
  it('cambia el docente y su nombre, sube la versión, audita, avisa e invalida la caché', async () => {
    const c = published();
    const out = await transfer(c.id);
    expect(d.store.courses.get(c.id)).toMatchObject({
      teacherId: NEW_ID,
      teacherName: 'Luis Huamán',
      version: 2,
      status: 'published',
    });
    expect(out).toMatchObject({ id: c.id, teacher: { id: NEW_ID, name: 'Luis Huamán' } });
    expect(d.store.audit.entries).toEqual([
      expect.objectContaining({
        courseId: c.id,
        actorId: directorId,
        action: 'course.transferred',
        before: { teacherId: 'docente-1', teacherName: 'Rosa Tineo' },
        after: { teacherId: NEW_ID, teacherName: 'Luis Huamán' },
        requestId: 'req-7',
      }),
    ]);
    const rows = d.store.outbox.rows.map((r) => r.payload as Record<string, unknown>);
    expect(rows).toContainEqual(
      expect.objectContaining({ list: true, slugs: [c.slug], categorySlug: c.category.slug }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({
        type: 'course.transferred',
        payload: {
          courseId: c.id,
          fromTeacherId: 'docente-1',
          toTeacherId: NEW_ID,
          teacherName: 'Luis Huamán',
        },
      }),
    );
    expect(d.kick).toHaveBeenCalled();
  });

  it('el borrador y las revisiones pendientes siguen con el curso', async () => {
    const c = published();
    d.store.seedSubmission({ courseId: c.id, kind: 'change', submittedBy: 'docente-1' });
    await transfer(c.id);
    expect(d.store.submissions.filter((s) => s.courseId === c.id)).toHaveLength(1);
    expect(d.store.submissions[0]!.status).toBe('pending');
  });

  it('errores: mismo docente, destino que no es docente o no existe, curso inexistente, auth caído', async () => {
    const c = published();
    profiles.set('docente-1', { id: 'docente-1', name: 'Rosa Tineo', role: 'teacher' });
    await expect(transfer(c.id, 'docente-1')).rejects.toMatchObject({ code: 'SAME_TEACHER' });
    await expect(transfer(c.id, 'alumno-1')).rejects.toMatchObject({
      code: 'TARGET_NOT_TEACHER',
    });
    await expect(transfer(c.id, '22222222-2222-4222-8222-222222222222')).rejects.toMatchObject({
      code: 'TARGET_NOT_TEACHER',
    });
    await expect(transfer('no-existe')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    down = true;
    await expect(transfer(c.id)).rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
    expect(d.store.courses.get(c.id)!.teacherId).toBe('docente-1');
    expect(d.store.audit.entries).toHaveLength(0);
  });

  it('también transfiere cursos en borrador o en revisión', async () => {
    const c = d.store.seedCourse({ status: 'in_review', teacherId: 'docente-1' });
    await transfer(c.id);
    expect(d.store.courses.get(c.id)!.teacherId).toBe(NEW_ID);
  });
});

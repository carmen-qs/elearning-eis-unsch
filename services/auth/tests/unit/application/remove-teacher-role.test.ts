import { describe, expect, it } from 'vitest';
import { changeRole } from '../../../src/application/use-cases/change-role.js';
import {
  listTeachers,
  removeTeacherRole,
} from '../../../src/application/use-cases/teacher-onboarding/index.js';
import { DomainError } from '../../../src/domain/errors.js';
import { ctx, makeDeps, seedDirectorUser, seedUser } from '../../support/deps.js';

// Spec 017 (US2, FR-013 a FR-015): quitar el rol Docente sin perder cursos ni compras.

async function setup() {
  const s = makeDeps();
  const dir = await seedDirectorUser(s);
  const doc = await seedUser(s, { email: 'doc@unsch.edu.pe', verified: true });
  doc.role = 'teacher';
  return { s, dir, doc };
}

describe('quitar el rol Docente', () => {
  it('con cursos activos responde TEACHER_HAS_ACTIVE_COURSES con la lista y no cambia nada', async () => {
    const { s, dir, doc } = await setup();
    s.catalog.courses.set(doc.id, [{ id: 'c1', title: 'SQL', status: 'published' }]);
    const err = await removeTeacherRole(s.deps, { actorId: dir.id, userId: doc.id, ...ctx }).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({
      code: 'TEACHER_HAS_ACTIVE_COURSES',
      details: { courses: [{ id: 'c1', title: 'SQL', status: 'published' }] },
    });
    expect(doc.role).toBe('teacher');
  });

  it('si el catálogo no responde: CATALOG_UNAVAILABLE', async () => {
    const { s, dir, doc } = await setup();
    s.catalog.down = true;
    await expect(
      removeTeacherRole(s.deps, { actorId: dir.id, userId: doc.id, ...ctx }),
    ).rejects.toBeInstanceOf(DomainError);
    await expect(
      removeTeacherRole(s.deps, { actorId: dir.id, userId: doc.id, ...ctx }),
    ).rejects.toMatchObject({ code: 'CATALOG_UNAVAILABLE' });
    expect(doc.role).toBe('teacher');
  });

  it('sin cursos activos: pasa a alumno, cierra sus sesiones y queda registrado', async () => {
    const { s, dir, doc } = await setup();
    await s.sessions.create(
      {
        sid: 's1',
        userId: doc.id,
        ip: ctx.ip,
        country: null,
        device: 'x',
        createdAt: s.clock.now(),
        refreshHash: 'h',
        suspicious: false,
      },
      10,
    );
    const out = await removeTeacherRole(s.deps, { actorId: dir.id, userId: doc.id, ...ctx });
    expect(out.role).toBe('student');
    expect(await s.sessions.exists(doc.id, 's1')).toBe(false);
    expect(s.roleChanges.changes.at(-1)).toMatchObject({
      targetUserId: doc.id,
      toRole: 'student',
      source: 'removal',
    });
    expect(s.audit.ofType('teacher_role.removed')[0]).toMatchObject({
      userId: doc.id,
      metadata: { actorId: dir.id, targetUserId: doc.id },
    });
  });

  it('una cuenta que no es docente: NOT_A_TEACHER; inexistente: NOT_FOUND; no Dirección: FORBIDDEN', async () => {
    const { s, dir, doc } = await setup();
    const ana = await seedUser(s);
    await expect(
      removeTeacherRole(s.deps, { actorId: dir.id, userId: ana.id, ...ctx }),
    ).rejects.toMatchObject({ code: 'NOT_A_TEACHER' });
    await expect(
      removeTeacherRole(s.deps, {
        actorId: dir.id,
        userId: '11111111-1111-4111-8111-111111111111',
        ...ctx,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      removeTeacherRole(s.deps, { actorId: ana.id, userId: doc.id, ...ctx }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('PUT /users/{id}/role aplica la misma validación al quitar el rol Docente', async () => {
    const { s, dir, doc } = await setup();
    s.catalog.courses.set(doc.id, [{ id: 'c1', title: 'SQL', status: 'in_review' }]);
    await expect(
      changeRole(s.deps, { actorId: dir.id, targetId: doc.id, role: 'student', ...ctx }),
    ).rejects.toMatchObject({ code: 'TEACHER_HAS_ACTIVE_COURSES' });
    s.catalog.courses.clear();
    const out = await changeRole(s.deps, {
      actorId: dir.id,
      targetId: doc.id,
      role: 'student',
      ...ctx,
    });
    expect(out.role).toBe('student');
    expect(s.roleChanges.changes.at(-1)).toMatchObject({ source: 'manual' });
  });

  it('lista los docentes con su fecha de alta, con búsqueda', async () => {
    const { s, dir, doc } = await setup();
    const page = await listTeachers(s.deps, { actorId: dir.id, limit: 20 });
    expect(page.items).toEqual([
      { id: doc.id, name: doc.name, email: doc.email, since: doc.createdAt },
    ]);
    expect((await listTeachers(s.deps, { actorId: dir.id, q: 'zzz', limit: 20 })).items).toEqual(
      [],
    );
  });
});

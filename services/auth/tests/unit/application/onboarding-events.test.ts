import { describe, expect, it } from 'vitest';
import {
  approveApplication,
  listOnboardingEvents,
  removeTeacherRole,
  submitApplication,
} from '../../../src/application/use-cases/teacher-onboarding/index.js';
import { ctx, makeDeps, seedDirectorUser, seedUser } from '../../support/deps.js';

// Spec 017 (US4, FR-023): historial de incorporación con quién hizo qué a quién.

const fields = {
  specialty: 'Bases de datos',
  bio: 'Ingeniero de sistemas con 8 años enseñando bases de datos en la UNSCH y en institutos.',
  profileUrl: 'https://www.linkedin.com/in/luis',
  proposedTitle: 'SQL desde cero',
  proposedSummary: 'Consultas, índices y diseño de tablas con ejemplos reales.',
};

describe('listOnboardingEvents', () => {
  it('solo eventos de incorporación, del más reciente al más antiguo, con actor y destino', async () => {
    const s = makeDeps();
    const dir = await seedDirectorUser(s);
    const luis = await seedUser(s, { email: 'luis@unsch.edu.pe', name: 'Luis Huamán' });
    const app = await submitApplication(s.deps, { actorId: luis.id, ...fields, ...ctx });
    s.clock.advance(1000);
    await approveApplication(s.deps, { actorId: dir.id, applicationId: app.id, ...ctx });
    s.clock.advance(1000);
    await removeTeacherRole(s.deps, { actorId: dir.id, userId: luis.id, ...ctx });
    // un evento de seguridad que no es de incorporación no aparece
    await s.audit.record({ type: 'login_failed', userId: luis.id, ip: '1.1.1.1', requestId: 'r' });

    const page = await listOnboardingEvents(s.deps, { actorId: dir.id, limit: 20 });
    expect(page.items.map((e) => e.type)).toEqual([
      'teacher_role.removed',
      'teacher_application.approved',
      'teacher_application.submitted',
    ]);
    expect(page.items[0]).toMatchObject({
      actor: { id: dir.id, name: dir.name },
      target: { id: luis.id, name: 'Luis Huamán', email: 'luis@unsch.edu.pe' },
    });

    const onlyApproved = await listOnboardingEvents(s.deps, {
      actorId: dir.id,
      type: 'teacher_application.approved',
      limit: 20,
    });
    expect(onlyApproved.items).toHaveLength(1);
    const byPerson = await listOnboardingEvents(s.deps, {
      actorId: dir.id,
      userId: luis.id,
      limit: 2,
    });
    expect(byPerson.items).toHaveLength(2);
    expect(byPerson.nextCursor).not.toBeNull();
    await expect(
      listOnboardingEvents(s.deps, { actorId: luis.id, limit: 20 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      listOnboardingEvents(s.deps, { actorId: dir.id, type: 'login_failed', limit: 20 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

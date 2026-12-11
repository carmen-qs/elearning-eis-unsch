import { describe, expect, it } from 'vitest';
import {
  approveApplication,
  getMyApplication,
  listApplications,
  rejectApplication,
  submitApplication,
} from '../../../src/application/use-cases/teacher-onboarding/index.js';
import { ctx, makeDeps, seedDirectorUser, seedUser } from '../../support/deps.js';

// Spec 017 (US1): postular para enseñar y la decisión de la Dirección.

const fields = {
  specialty: 'Bases de datos',
  bio: 'Ingeniero de sistemas con 8 años enseñando bases de datos en la UNSCH y en institutos.',
  profileUrl: 'https://www.linkedin.com/in/luis-huaman',
  proposedTitle: 'SQL desde cero',
  proposedSummary: 'Consultas, índices y diseño de tablas con ejemplos reales.',
};

async function setup() {
  const s = makeDeps();
  const dir = await seedDirectorUser(s);
  const luis = await seedUser(s, { email: 'luis@unsch.edu.pe', verified: true });
  const apply = () => submitApplication(s.deps, { actorId: luis.id, ...fields, ...ctx });
  return { s, dir, luis, apply };
}

describe('postular', () => {
  it('un alumno postula; ve su solicitud pendiente y queda registrado', async () => {
    const { s, luis, apply } = await setup();
    expect(await getMyApplication(s.deps, { actorId: luis.id })).toEqual({
      application: null,
      canApplyAt: null,
    });
    const app = await apply();
    expect(app).toMatchObject({ status: 'pending', userId: luis.id, ...fields });
    expect((await getMyApplication(s.deps, { actorId: luis.id })).application?.id).toBe(app.id);
    expect(s.audit.ofType('teacher_application.submitted')[0]).toMatchObject({
      userId: luis.id,
      metadata: { actorId: luis.id, applicationId: app.id },
    });
  });

  it('un docente no postula; una pendiente da APPLICATION_PENDING; datos inválidos, VALIDATION_ERROR', async () => {
    const { s, luis, apply } = await setup();
    await expect(
      submitApplication(s.deps, { actorId: luis.id, ...fields, profileUrl: 'http://x.pe', ...ctx }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await apply();
    await expect(apply()).rejects.toMatchObject({ code: 'APPLICATION_PENDING' });
    const doc = await seedUser(s, { email: 'doc@unsch.edu.pe' });
    doc.role = 'teacher';
    await expect(
      submitApplication(s.deps, { actorId: doc.id, ...fields, ...ctx }),
    ).rejects.toMatchObject({ code: 'ALREADY_TEACHER' });
  });

  it('tras un rechazo, reintentar antes de 30 días da REAPPLY_TOO_SOON con canApplyAt', async () => {
    const { s, dir, luis, apply } = await setup();
    const app = await apply();
    await rejectApplication(s.deps, {
      actorId: dir.id,
      applicationId: app.id,
      reason: 'Falta experiencia comprobable en el tema',
      ...ctx,
    });
    const mine = await getMyApplication(s.deps, { actorId: luis.id });
    expect(mine.application).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Falta experiencia comprobable en el tema',
    });
    const at = new Date(s.clock.now().getTime() + 30 * 86_400_000);
    expect(mine.canApplyAt?.toISOString()).toBe(at.toISOString());
    await expect(apply()).rejects.toMatchObject({
      code: 'REAPPLY_TOO_SOON',
      details: { canApplyAt: at.toISOString() },
    });
    s.clock.advance(30 * 86_400_000);
    expect((await apply()).status).toBe('pending');
  });
});

describe('decidir', () => {
  it('la Dirección ve las pendientes de la más antigua a la más reciente, con la cuenta', async () => {
    const { s, dir, apply } = await setup();
    await apply();
    const ana = await seedUser(s, { email: 'ana2@unsch.edu.pe' });
    s.clock.advance(1000);
    await submitApplication(s.deps, { actorId: ana.id, ...fields, ...ctx });
    const page = await listApplications(s.deps, { actorId: dir.id, status: 'pending', limit: 20 });
    expect(page.items.map((i) => i.user.email)).toEqual(['luis@unsch.edu.pe', 'ana2@unsch.edu.pe']);
    await expect(
      listApplications(s.deps, { actorId: ana.id, status: 'pending', limit: 20 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('aprobar: rol Docente (source=application), correo con enlace al panel y auditoría', async () => {
    const { s, dir, luis, apply } = await setup();
    const app = await apply();
    const out = await approveApplication(s.deps, {
      actorId: dir.id,
      applicationId: app.id,
      ...ctx,
    });
    expect(out).toMatchObject({ status: 'approved', decidedBy: dir.id });
    expect(luis.role).toBe('teacher');
    expect(s.roleChanges.changes.at(-1)).toMatchObject({
      targetUserId: luis.id,
      changedBy: dir.id,
      toRole: 'teacher',
      source: 'application',
    });
    expect(s.emailSender.sent.at(-1)).toMatchObject({
      type: 'teacher_application_approved',
      to: 'luis@unsch.edu.pe',
      link: 'https://eis.test/docente',
    });
    expect(s.audit.ofType('teacher_application.approved')[0]).toMatchObject({
      userId: luis.id,
      metadata: { actorId: dir.id, targetUserId: luis.id, applicationId: app.id },
    });
    await expect(
      rejectApplication(s.deps, {
        actorId: dir.id,
        applicationId: app.id,
        reason: 'Motivo cualquiera suficiente',
        ...ctx,
      }),
    ).rejects.toMatchObject({ code: 'APPLICATION_ALREADY_DECIDED' });
  });

  it('rechazar: motivo de 10–500 caracteres y correo con el motivo', async () => {
    const { s, dir, apply } = await setup();
    const app = await apply();
    for (const reason of ['corto', 'x'.repeat(501)]) {
      await expect(
        rejectApplication(s.deps, { actorId: dir.id, applicationId: app.id, reason, ...ctx }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    await rejectApplication(s.deps, {
      actorId: dir.id,
      applicationId: app.id,
      reason: '  El enlace de perfil no muestra experiencia  ',
      ...ctx,
    });
    expect(s.emailSender.sent.at(-1)).toMatchObject({
      type: 'teacher_application_rejected',
      reason: 'El enlace de perfil no muestra experiencia',
      link: 'https://eis.test/ensena',
    });
    await expect(
      approveApplication(s.deps, { actorId: dir.id, applicationId: app.id, ...ctx }),
    ).rejects.toMatchObject({ code: 'APPLICATION_ALREADY_DECIDED' });
    await expect(
      approveApplication(s.deps, {
        actorId: dir.id,
        applicationId: '11111111-1111-4111-8111-111111111111',
        ...ctx,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('aprobar a quien ya es docente (por una invitación) no cambia su rol otra vez', async () => {
    const { s, dir, luis, apply } = await setup();
    const app = await apply();
    luis.role = 'teacher';
    const before = s.roleChanges.changes.length;
    await approveApplication(s.deps, { actorId: dir.id, applicationId: app.id, ...ctx });
    expect(s.roleChanges.changes).toHaveLength(before);
    expect(luis.role).toBe('teacher');
  });
});

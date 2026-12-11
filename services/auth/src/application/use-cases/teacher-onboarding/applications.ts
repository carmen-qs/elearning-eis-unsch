import { DomainError } from '../../../domain/errors.js';
import {
  canApplyAt,
  validateApplication,
  type ApplicationFields,
  type ApplicationStatus,
} from '../../../domain/teacher-application.js';
import type { TeacherApplicationRecord } from '../../ports/teacher-application-repository.js';
import type { Deps, RequestContext } from '../deps.js';
import { requireDirector } from '../require-director.js';

const alreadyDecided = () =>
  new DomainError('APPLICATION_ALREADY_DECIDED', 'Esta solicitud ya fue resuelta');

/** Cuándo puede volver a postular: solo tras un rechazo reciente (FR-003). */
function nextApplyAt(last: TeacherApplicationRecord | null, now: Date): Date | null {
  if (last?.status !== 'rejected' || !last.decidedAt) return null;
  const at = canApplyAt(last.decidedAt);
  return at > now ? at : null;
}

/** Spec 017 (US1, FR-002, FR-003): un alumno postula para enseñar. */
export async function submitApplication(
  deps: Deps,
  input: RequestContext & ApplicationFields & { actorId: string },
): Promise<TeacherApplicationRecord> {
  const user = await deps.users.findById(input.actorId);
  if (!user) throw new DomainError('NOT_FOUND', 'No existe una cuenta con ese identificador');
  if (user.role !== 'student') {
    throw new DomainError('ALREADY_TEACHER', 'Tu cuenta ya es docente o de la Dirección');
  }
  const v = validateApplication(input);
  if (!v.ok)
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', v.issues);
  const now = deps.clock.now();
  const last = await deps.teacherApplications.latestForUser(user.id);
  if (last?.status === 'pending') {
    throw new DomainError('APPLICATION_PENDING', 'Ya tienes una solicitud pendiente de revisión');
  }
  const at = nextApplyAt(last, now);
  if (at) {
    throw new DomainError(
      'REAPPLY_TOO_SOON',
      'Podrás volver a postular 30 días después del rechazo',
      { canApplyAt: at.toISOString() },
    );
  }
  const app = await deps.teacherApplications.create(user.id, v.value, now);
  await deps.audit.record({
    type: 'teacher_application.submitted',
    userId: user.id,
    ip: input.ip,
    requestId: input.requestId,
    metadata: { actorId: user.id, applicationId: app.id },
  });
  return app;
}

/** FR-004: estado de la última solicitud y, tras un rechazo reciente, desde cuándo puede volver a postular. */
export async function getMyApplication(deps: Deps, input: { actorId: string }) {
  const application = await deps.teacherApplications.latestForUser(input.actorId);
  return { application, canApplyAt: nextApplyAt(application, deps.clock.now()) };
}

export async function listApplications(
  deps: Deps,
  input: { actorId: string; status: ApplicationStatus; limit: number; cursor?: string },
) {
  await requireDirector(deps, input.actorId);
  return deps.teacherApplications.list(
    { status: input.status },
    { limit: input.limit, ...(input.cursor ? { cursor: input.cursor } : {}) },
  );
}

/** FR-006: aprobar asigna el rol Docente y avisa por correo. Su sesión toma el rol nuevo al renovar el token. */
export async function approveApplication(
  deps: Deps,
  input: RequestContext & { actorId: string; applicationId: string },
): Promise<TeacherApplicationRecord> {
  const actor = await requireDirector(deps, input.actorId);
  const app = await deps.teacherApplications.findById(input.applicationId);
  if (!app) throw new DomainError('NOT_FOUND', 'La solicitud no existe');
  const out = await deps.teacherApplications.approve(app.id, actor.id, deps.clock.now());
  if (!out) throw alreadyDecided();
  await deps.emailSender.send({
    type: 'teacher_application_approved',
    to: out.user.email,
    name: out.user.name,
    link: `${deps.webBaseUrl}/docente`,
    requestId: input.requestId,
    locale: 'es',
  });
  await deps.audit.record({
    type: 'teacher_application.approved',
    userId: out.user.id,
    ip: input.ip,
    requestId: input.requestId,
    metadata: { actorId: actor.id, targetUserId: out.user.id, applicationId: app.id },
  });
  return out.application;
}

/** FR-006: rechazar con un motivo de 10–500 caracteres, que la persona ve y recibe por correo. */
export async function rejectApplication(
  deps: Deps,
  input: RequestContext & { actorId: string; applicationId: string; reason: string },
): Promise<TeacherApplicationRecord> {
  const actor = await requireDirector(deps, input.actorId);
  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 500) {
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', [
      { campo: 'reason', motivo: 'El motivo debe tener entre 10 y 500 caracteres' },
    ]);
  }
  const app = await deps.teacherApplications.findById(input.applicationId);
  if (!app) throw new DomainError('NOT_FOUND', 'La solicitud no existe');
  const rejected = await deps.teacherApplications.reject(
    app.id,
    reason,
    actor.id,
    deps.clock.now(),
  );
  if (!rejected) throw alreadyDecided();
  const user = await deps.users.findById(app.userId);
  if (user) {
    await deps.emailSender.send({
      type: 'teacher_application_rejected',
      to: user.email,
      name: user.name,
      link: `${deps.webBaseUrl}/ensena`,
      reason,
      requestId: input.requestId,
      locale: 'es',
    });
  }
  await deps.audit.record({
    type: 'teacher_application.rejected',
    userId: app.userId,
    ip: input.ip,
    requestId: input.requestId,
    metadata: { actorId: actor.id, targetUserId: app.userId, applicationId: app.id, reason },
  });
  return rejected;
}

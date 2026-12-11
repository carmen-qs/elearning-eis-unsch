import { DomainError } from '../../../domain/errors.js';
import {
  canResend,
  effectiveStatus,
  invitationExpiry,
  maskEmail,
  validateInvitationInput,
  type InvitationStatus,
} from '../../../domain/teacher-invitation.js';
import type { TeacherInvitationRecord } from '../../ports/teacher-invitation-repository.js';
import type { Page } from '../../ports/session-history-repository.js';
import type { Deps, RequestContext } from '../deps.js';
import { requireDirector } from '../require-director.js';

/** Invitación con su estado efectivo (una pendiente vencida se muestra `expired`). */
export function withEffectiveStatus(deps: Deps, inv: TeacherInvitationRecord) {
  return { ...inv, status: effectiveStatus(inv, deps.clock.now()) };
}

const notFound = () => new DomainError('NOT_FOUND', 'La invitación no existe');

/** Correo con el enlace de un solo uso. El token en claro solo viaja en el correo. */
async function sendInvitationEmail(
  deps: Deps,
  inv: TeacherInvitationRecord,
  token: string,
  inviterName: string,
  requestId: string,
) {
  await deps.emailSender.send({
    type: 'teacher_invitation',
    to: inv.email,
    name: inv.name,
    link: `${deps.webBaseUrl}/invitacion/${token}`,
    expiresAt: inv.expiresAt,
    inviterName,
    requestId,
    locale: 'es',
  });
}

/** Spec 017 (US2, FR-008, FR-012): la Dirección invita a una persona a ser docente. */
export async function inviteTeacher(
  deps: Deps,
  input: RequestContext & { actorId: string; name: string; email: string },
): Promise<TeacherInvitationRecord> {
  const actor = await requireDirector(deps, input.actorId);
  const v = validateInvitationInput(input);
  if (!v.ok)
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', v.issues);
  const existing = await deps.users.findByEmail(v.email);
  if (existing && existing.role !== 'student') {
    throw new DomainError('ALREADY_TEACHER', 'Esa cuenta ya es docente o de la Dirección');
  }
  const now = deps.clock.now();
  const token = deps.opaque.generate();
  const inv = await deps.teacherInvitations.create({
    email: v.email,
    name: v.name,
    tokenHash: token.hash,
    expiresAt: invitationExpiry(now),
    invitedBy: actor.id,
    now,
  });
  await sendInvitationEmail(deps, inv, token.token, actor.name, input.requestId);
  await deps.audit.record({
    type: 'teacher_invitation.created',
    userId: existing?.id ?? null,
    ip: input.ip,
    requestId: input.requestId,
    metadata: { actorId: actor.id, email: inv.email, invitationId: inv.id },
  });
  return inv;
}

/** Reenviar: token y vencimiento nuevos; el enlace anterior deja de servir. */
export async function resendInvitation(
  deps: Deps,
  input: RequestContext & { actorId: string; invitationId: string },
): Promise<TeacherInvitationRecord> {
  const actor = await requireDirector(deps, input.actorId);
  const inv = await deps.teacherInvitations.findById(input.invitationId);
  if (!inv) throw notFound();
  const now = deps.clock.now();
  const notResendable = () =>
    new DomainError(
      'INVITATION_NOT_RESENDABLE',
      'Solo se reenvían invitaciones pendientes o vencidas',
    );
  if (!canResend(effectiveStatus(inv, now))) throw notResendable();
  const token = deps.opaque.generate();
  const renewed = await deps.teacherInvitations.renew(
    inv.id,
    token.hash,
    invitationExpiry(now),
    now,
  );
  if (!renewed) throw notResendable();
  await sendInvitationEmail(deps, renewed, token.token, actor.name, input.requestId);
  await deps.audit.record({
    type: 'teacher_invitation.resent',
    userId: null,
    ip: input.ip,
    requestId: input.requestId,
    metadata: { actorId: actor.id, email: renewed.email, invitationId: renewed.id },
  });
  return renewed;
}

export async function revokeInvitation(
  deps: Deps,
  input: RequestContext & { actorId: string; invitationId: string },
): Promise<TeacherInvitationRecord> {
  const actor = await requireDirector(deps, input.actorId);
  const inv = await deps.teacherInvitations.findById(input.invitationId);
  if (!inv) throw notFound();
  const revoked = await deps.teacherInvitations.revoke(inv.id, deps.clock.now());
  if (!revoked) {
    throw new DomainError('INVITATION_NOT_PENDING', 'Solo se revocan invitaciones pendientes');
  }
  await deps.audit.record({
    type: 'teacher_invitation.revoked',
    userId: null,
    ip: input.ip,
    requestId: input.requestId,
    metadata: { actorId: actor.id, email: revoked.email, invitationId: revoked.id },
  });
  return revoked;
}

export async function listInvitations(
  deps: Deps,
  input: { actorId: string; status?: InvitationStatus; limit: number; cursor?: string },
): Promise<Page<TeacherInvitationRecord>> {
  await requireDirector(deps, input.actorId);
  const page = await deps.teacherInvitations.list(
    { ...(input.status ? { status: input.status } : {}), now: deps.clock.now() },
    { limit: input.limit, ...(input.cursor ? { cursor: input.cursor } : {}) },
  );
  return { ...page, items: page.items.map((i) => withEffectiveStatus(deps, i)) };
}

/** 10 intentos cada 15 min por IP en los enlaces públicos de invitación. */
export async function enforceInvitationLimit(deps: Deps, ip: string): Promise<void> {
  const res = await deps.invitationLimiter.hit(`invitation:ip:${ip}`);
  if (res.allowed) return;
  throw new DomainError('RATE_LIMITED', 'Demasiados intentos. Intenta más tarde.', {
    retryAfterSeconds: res.retryAfterSeconds,
  });
}

/** Invitación vigente por su token, o el error que corresponde (404 inválida, 410 vencida/usada/revocada). */
export async function pendingByToken(deps: Deps, token: string): Promise<TeacherInvitationRecord> {
  const inv = await deps.teacherInvitations.findByTokenHash(deps.opaque.hash(token));
  if (!inv) throw new DomainError('INVITATION_INVALID', 'El enlace de invitación no es válido');
  switch (effectiveStatus(inv, deps.clock.now())) {
    case 'expired':
      throw new DomainError(
        'INVITATION_EXPIRED',
        'La invitación venció. Pide a la Dirección que te la reenvíe.',
      );
    case 'accepted':
      throw new DomainError('INVITATION_USED', 'Esta invitación ya fue usada');
    case 'revoked':
      throw new DomainError('INVITATION_REVOKED', 'La Dirección revocó esta invitación');
    default:
      return inv;
  }
}

/** Página pública de la invitación: no revela el correo completo. */
export async function getInvitation(deps: Deps, input: RequestContext & { token: string }) {
  await enforceInvitationLimit(deps, input.ip);
  const inv = await pendingByToken(deps, input.token);
  return {
    status: 'pending' as const,
    name: inv.name,
    emailMasked: maskEmail(inv.email),
    hasAccount: (await deps.users.findByEmail(inv.email)) !== null,
    expiresAt: inv.expiresAt,
  };
}

/** Trabajo diario: marca `expired` las pendientes vencidas y lo registra. */
export async function expireInvitations(deps: Deps, ctx: RequestContext): Promise<number> {
  const expired = await deps.teacherInvitations.expireDue(deps.clock.now());
  for (const inv of expired) {
    await deps.audit.record({
      type: 'teacher_invitation.expired',
      userId: null,
      ip: ctx.ip,
      requestId: ctx.requestId,
      metadata: { email: inv.email, invitationId: inv.id },
    });
  }
  return expired.length;
}

import { DomainError } from '../../../domain/errors.js';
import {
  validatePassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from '../../../domain/password-policy.js';
import type { AcceptAs } from '../../ports/teacher-invitation-repository.js';
import type { Deps, RequestContext } from '../deps.js';
import { openSession, type LoginResult } from '../login.js';
import { enforceInvitationLimit, pendingByToken } from './invitations.js';

export interface AcceptInvitationInput extends RequestContext {
  token: string;
  /** Cuenta con sesión iniciada (si la hay). */
  actorId?: string | undefined;
  /** Sin cuenta: nombre (opcional; por defecto el de la invitación) y contraseña. */
  name?: string | undefined;
  password?: string | undefined;
  userAgent?: string | undefined;
}

/**
 * Spec 017 (US2, FR-009 a FR-011): aceptar la invitación. Sin cuenta se crea la cuenta docente verificada (el correo
 * llegó a su buzón); con cuenta hace falta haber iniciado sesión con ese mismo correo. Abre una sesión nueva.
 */
export async function acceptInvitation(
  deps: Deps,
  input: AcceptInvitationInput,
): Promise<LoginResult> {
  await enforceInvitationLimit(deps, input.ip);
  const inv = await pendingByToken(deps, input.token);
  const existing = await deps.users.findByEmail(inv.email);
  let as: AcceptAs;
  if (input.actorId) {
    if (!existing || existing.id !== input.actorId) {
      throw new DomainError(
        'INVITATION_EMAIL_MISMATCH',
        'La invitación es para otro correo. Cierra sesión e ingresa con la cuenta invitada.',
      );
    }
    if (existing.role === 'director') {
      throw new DomainError('ALREADY_TEACHER', 'Esa cuenta ya es de la Dirección');
    }
    as = { userId: existing.id };
  } else if (existing) {
    throw new DomainError(
      'LOGIN_REQUIRED',
      'Ese correo ya tiene una cuenta: inicia sesión para aceptar la invitación.',
    );
  } else {
    const password = input.password ?? '';
    if (!validatePassword(password).ok) {
      throw new DomainError(
        'WEAK_PASSWORD',
        `La contraseña debe tener entre ${MIN_PASSWORD_LENGTH} y ${MAX_PASSWORD_LENGTH} caracteres`,
      );
    }
    const name = (input.name ?? inv.name).trim();
    if (name.length < 2 || name.length > 120) {
      throw new DomainError('VALIDATION_ERROR', 'El nombre debe tener entre 2 y 120 caracteres');
    }
    as = {
      newUser: {
        name,
        email: inv.email,
        passwordHash: await deps.hasher.hash(password),
        role: 'teacher',
        emailVerifiedAt: deps.clock.now(),
      },
    };
  }

  const user = await deps.teacherInvitations
    .accept(inv, as, deps.clock.now())
    .catch((err: unknown) => {
      // Dos aceptaciones simultáneas sin cuenta: la segunda choca con el correo ya creado.
      if (err instanceof DomainError && err.code === 'EMAIL_IN_USE') return null;
      throw err;
    });
  if (!user) throw new DomainError('INVITATION_USED', 'Esta invitación ya fue usada');

  await deps.audit.record({
    type: 'teacher_invitation.accepted',
    userId: user.id,
    ip: input.ip,
    requestId: input.requestId,
    metadata: { invitationId: inv.id, actorId: user.id, email: inv.email },
  });
  // Las sesiones previas llevan el rol anterior en el token: se cierran (FR-011).
  if ('userId' in as) {
    const closed = await deps.sessions.revokeAll(user.id);
    await deps.sessionHistory.close(closed, 'role_changed', deps.clock.now());
  }
  return openSession(deps, user, {
    ip: input.ip,
    requestId: input.requestId,
    userAgent: input.userAgent,
  });
}

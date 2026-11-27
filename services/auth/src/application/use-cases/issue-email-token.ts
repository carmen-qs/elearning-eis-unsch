import { expiresAtFor, type EmailTokenType } from '../../domain/email-token.js';
import type { UserRecord } from '../ports/user-repository.js';
import type { Deps } from './deps.js';

const PATHS: Record<EmailTokenType, string> = {
  verify_email: '/verificar-correo',
  reset_password: '/restablecer-contrasena',
};

/** Emite un token de un solo uso (invalida los anteriores del mismo tipo) y lo envía por correo. */
export async function issueEmailToken(
  deps: Deps,
  user: UserRecord,
  type: EmailTokenType,
  requestId: string,
) {
  const now = deps.clock.now();
  await deps.emailTokens.invalidateAll(user.id, type, now);
  const { token, hash } = deps.opaque.generate();
  const expiresAt = expiresAtFor(type, now);
  await deps.emailTokens.create({ userId: user.id, type, tokenHash: hash, expiresAt });
  await deps.emailSender.send({
    type,
    to: user.email,
    name: user.name,
    link: `${deps.webBaseUrl}${PATHS[type]}?token=${encodeURIComponent(token)}`,
    expiresAt,
    requestId,
    locale: 'es',
  });
}

/** Un fallo del servicio de correo no debe bloquear la operación: se advierte y se permite reintentar. */
export async function issueEmailTokenSafely(
  deps: Deps,
  user: UserRecord,
  type: EmailTokenType,
  requestId: string,
) {
  try {
    await issueEmailToken(deps, user, type, requestId);
  } catch (err) {
    // Nunca registrar el enlace ni el token.
    deps.logger.warn(
      {
        userId: user.id,
        requestId,
        type,
        error: err instanceof Error ? err.message : 'desconocido',
      },
      'No se pudo enviar el correo',
    );
  }
}

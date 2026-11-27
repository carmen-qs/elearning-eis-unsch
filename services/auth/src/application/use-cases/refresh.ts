import { DomainError } from '../../domain/errors.js';
import { decodeRefreshToken, encodeRefreshToken } from '../../domain/session.js';
import type { Deps, RequestContext } from './deps.js';

export interface RefreshResult {
  accessToken: string;
  expiresIn: number;
  /** Ausente cuando la rotación ya la hizo una petición concurrente (ventana de gracia). */
  refreshToken: string | undefined;
}

const CLOSED = 'Tu sesión ya no es válida. Inicia sesión de nuevo.';
const EVICTED =
  'Tu sesión se cerró porque iniciaste sesión en otro dispositivo. Vuelve a ingresar.';

/**
 * Renueva el acceso y rota el refresh. Reutilizar un refresh ya rotado indica robo: se cierra la
 * sesión completa (research R-02).
 */
export async function refresh(
  deps: Deps,
  input: RequestContext & { refreshToken: string | undefined },
): Promise<RefreshResult> {
  const parsed = input.refreshToken ? decodeRefreshToken(input.refreshToken) : null;
  if (!parsed) throw new DomainError('SESSION_CLOSED', CLOSED);
  const { userId, sid, token } = parsed;

  if (!(await deps.sessions.exists(userId, sid))) {
    if (await deps.sessions.wasEvicted(userId, sid)) {
      throw new DomainError('SESSION_EVICTED', EVICTED);
    }
    throw new DomainError('SESSION_CLOSED', CLOSED);
  }
  const user = await deps.users.findById(userId);
  if (!user) {
    await deps.sessions.revoke(userId, sid);
    throw new DomainError('SESSION_CLOSED', CLOSED);
  }

  const now = deps.clock.now();
  const next = deps.opaque.generate();
  const outcome = await deps.sessions.rotateRefresh(
    userId,
    sid,
    deps.opaque.hash(token),
    next.hash,
    now,
  );

  if (outcome === 'missing') throw new DomainError('SESSION_CLOSED', CLOSED);
  // Rotación concurrente legítima (p. ej. dos pestañas): la cookie nueva ya viaja en la otra respuesta.
  const rotated = outcome === 'ok';
  if (outcome === 'reused') {
    await deps.sessions.revoke(userId, sid);
    await deps.sessionHistory.close([sid], 'token_reuse', now);
    await deps.audit.record({
      type: 'token_reuse',
      userId,
      ip: input.ip,
      requestId: input.requestId,
    });
    throw new DomainError(
      'TOKEN_REUSED',
      'Se detectó un uso indebido de tu sesión. Inicia sesión de nuevo.',
    );
  }

  const access = await deps.tokens.signAccess({
    sub: user.id,
    sid,
    role: user.role,
    ev: user.emailVerifiedAt !== null,
    name: user.name,
  });
  return {
    accessToken: access.token,
    expiresIn: access.expiresIn,
    refreshToken: rotated ? encodeRefreshToken(userId, sid, next.token) : undefined,
  };
}

import { DomainError } from '../../domain/errors.js';
import { normalizeEmail } from '../../domain/email-normalizer.js';
import { findConflictingSessions } from '../../domain/suspicious-access.js';
import { deviceLabel, encodeRefreshToken } from '../../domain/session.js';
import type { UserRecord } from '../ports/user-repository.js';
import type { Deps, RequestContext } from './deps.js';
import { reconcileExpiredSessions } from './reconcile-expired-sessions.js';

export interface LoginInput extends RequestContext {
  email: string;
  password: string;
  deviceName?: string | undefined;
  userAgent?: string | undefined;
}

export interface LoginResult {
  user: UserRecord;
  accessToken: string;
  expiresIn: number;
  /** Valor compuesto `uid.sid.token` para la cookie `refresh_token`. */
  refreshToken: string;
  /** Sesiones cerradas por superar el límite (US3). */
  evictedSessions: Array<{ id: string; device: string; createdAt: Date }>;
}

const INVALID = 'Correo o contraseña incorrectos';

const lockedMessage = (seconds: number) => {
  const minutes = Math.ceil(seconds / 60);
  const wait =
    seconds >= 60
      ? `${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`
      : `${seconds} ${seconds === 1 ? 'segundo' : 'segundos'}`;
  return `Demasiados intentos fallidos. Intenta de nuevo en ${wait}.`;
};

/** US2: inicio de sesión. Los errores de credenciales son genéricos (FR-014). */
export async function login(deps: Deps, input: LoginInput): Promise<LoginResult> {
  const email = normalizeEmail(input.email);
  const key = { ip: input.ip, accountKey: deps.opaque.hash(email) };

  // FR-013: el bloqueo se comprueba ANTES de la base de datos y de argon2, para que el tráfico
  // bloqueado no consuma la cola de hashing. El mensaje no revela si la cuenta existe.
  const status = await deps.throttle.check(key);
  if (status.blocked) {
    await deps.audit.record({
      type: 'login_blocked',
      userId: null,
      ip: input.ip,
      requestId: input.requestId,
    });
    throw new DomainError('LOCKED', lockedMessage(status.retryAfterSeconds), {
      retryAfterSeconds: status.retryAfterSeconds,
    });
  }

  const user = await deps.users.findByEmail(email);

  if (!user) {
    // Mismo costo que una verificación real: evita enumerar cuentas por tiempo de respuesta.
    await deps.hasher.hash(input.password);
    await deps.throttle.recordFailure(key);
    await deps.audit.record({
      type: 'login_failed',
      userId: null,
      ip: input.ip,
      requestId: input.requestId,
      metadata: { reason: 'unknown_account' },
    });
    throw new DomainError('INVALID_CREDENTIALS', INVALID);
  }
  // SERVICE_BUSY (cola de argon2 llena) se propaga tal cual: no es un fallo de credenciales.
  if (!(await deps.hasher.verify(user.passwordHash, input.password))) {
    await deps.throttle.recordFailure(key);
    await deps.audit.record({
      type: 'login_failed',
      userId: user.id,
      ip: input.ip,
      requestId: input.requestId,
      metadata: { reason: 'bad_password' },
    });
    throw new DomainError('INVALID_CREDENTIALS', INVALID);
  }

  await deps.throttle.recordSuccess(key);
  return openSession(deps, user, input);
}

/**
 * Abre una sesión para una cuenta ya autenticada: Redis (con el límite de sesiones), historial, marca de acceso
 * sospechoso y token de acceso. La usa el inicio de sesión y, en la spec 017, la aceptación de una invitación.
 */
export async function openSession(
  deps: Deps,
  user: UserRecord,
  input: RequestContext & { deviceName?: string | undefined; userAgent?: string | undefined },
): Promise<LoginResult> {
  await reconcileExpiredSessions(deps, user.id);

  const now = deps.clock.now();
  const sid = deps.newId();
  const refresh = deps.opaque.generate();
  const device = deviceLabel(input.userAgent, input.deviceName);
  const country = deps.geo.country(input.ip);

  const { evicted } = await deps.sessions.create(
    {
      sid,
      userId: user.id,
      ip: input.ip,
      country,
      device,
      createdAt: now,
      refreshHash: refresh.hash,
      suspicious: false,
    },
    deps.maxActiveSessions,
  );
  try {
    await deps.sessionHistory.open({
      id: sid,
      userId: user.id,
      device,
      ip: input.ip,
      country,
      createdAt: now,
    });

    // US3: cerrar el historial de las sesiones expulsadas por el límite y auditarlas.
    if (evicted.length > 0) {
      await deps.sessionHistory.close(
        evicted.map((e) => e.sid),
        'limit_exceeded',
        now,
      );
      for (const e of evicted) {
        await deps.audit.record({
          type: 'session_evicted',
          userId: user.id,
          ip: input.ip,
          requestId: input.requestId,
          metadata: { evictedSessionId: e.sid, device: e.device },
        });
      }
    }

    // Inicios simultáneos: esta misma sesión pudo ser expulsada por otra antes de registrarse en
    // el historial (el cierre de la otra petición no encontró la fila). Se cierra aquí para que el
    // historial coincida con Redis.
    if (!(await deps.sessions.exists(user.id, sid))) {
      const reason = (await deps.sessions.wasEvicted(user.id, sid)) ? 'limit_exceeded' : 'expired';
      await deps.sessionHistory.close([sid], reason, deps.clock.now());
    }

    // La marca de acceso sospechoso es informativa (FR-012): si falla no impide iniciar sesión.
    await tolerate(deps, input, 'suspicious_flag', () =>
      flagSuspiciousAccess(deps, { userId: user.id, sid, country, now, input }),
    );

    const access = await deps.tokens.signAccess({
      sub: user.id,
      sid,
      role: user.role,
      ev: user.emailVerifiedAt !== null,
      name: user.name,
    });
    // La auditoría no debe tumbar un inicio de sesión que ya salió bien.
    await tolerate(deps, input, 'audit_login_ok', () =>
      deps.audit.record({
        type: 'login_ok',
        userId: user.id,
        ip: input.ip,
        requestId: input.requestId,
      }),
    );

    return {
      user,
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refreshToken: encodeRefreshToken(user.id, sid, refresh.token),
      evictedSessions: evicted.map((e) => ({
        id: e.sid,
        device: e.device,
        createdAt: e.createdAt,
      })),
    };
  } catch (err) {
    // Hallazgo 13: no dejar una sesión viva cuyo token nunca llegó al cliente.
    await tolerate(deps, input, 'login_rollback', async () => {
      await deps.sessions.revoke(user.id, sid);
      await deps.sessionHistory.close([sid], 'logout', deps.clock.now());
    });
    throw err;
  }
}

/** Ejecuta un paso secundario; si falla lo registra (sin datos sensibles) y continúa. */
async function tolerate(
  deps: Deps,
  input: RequestContext,
  step: string,
  fn: () => Promise<unknown>,
): Promise<void> {
  try {
    await fn();
  } catch (err) {
    deps.logger.warn(
      { step, requestId: input.requestId, error: err instanceof Error ? err.message : 'error' },
      'Paso secundario del inicio de sesión fallido',
    );
  }
}

/**
 * US6 (FR-012): si otra sesión activa de la cuenta está en un país distinto dentro de la ventana,
 * se marcan ambas (Redis e historial) y se audita. No bloquea el inicio de sesión.
 */
async function flagSuspiciousAccess(
  deps: Deps,
  args: {
    userId: string;
    sid: string;
    country: string | null;
    now: Date;
    input: RequestContext;
  },
): Promise<void> {
  const { userId, sid, country, now, input } = args;
  if (!country) return;
  const active = await deps.sessions.listActive(userId);
  const current = active.find((a) => a.sid === sid);
  if (!current) return; // ya fue expulsada por otro inicio simultáneo
  const conflicts = findConflictingSessions(
    { id: sid, country, createdAt: current.createdAt },
    active.map((a) => ({ id: a.sid, country: a.country, createdAt: a.createdAt })),
    deps.suspiciousWindowMs,
  );
  if (conflicts.length === 0) return;

  const ids = [sid, ...conflicts];
  await Promise.all(ids.map((id) => deps.sessions.markSuspicious(userId, id)));
  await deps.sessionHistory.markSuspicious(ids, now);
  await deps.audit.record({
    type: 'session_suspicious',
    userId,
    ip: input.ip,
    requestId: input.requestId,
    metadata: {
      sessionId: sid,
      conflictingSessionIds: conflicts.join(','),
      countries: [
        country,
        ...conflicts.map((id) => active.find((a) => a.sid === id)?.country),
      ].join(','),
    },
  });
}

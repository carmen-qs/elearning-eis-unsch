import { describe, expect, it } from 'vitest';
import { login } from '../../../src/application/use-cases/login.js';
import { logout } from '../../../src/application/use-cases/logout.js';
import { refresh } from '../../../src/application/use-cases/refresh.js';
import { claimsOf, ctx, makeDeps, seedUser } from '../../support/deps.js';

// data-model.md: sessions.end_reason = limit_exceeded, sessions.ended_at (FR-009)
const creds = { email: 'ana@unsch.edu.pe', password: 'una-clave-larga-1' };

async function twoSessions() {
  const s = makeDeps({ maxActiveSessions: 2 });
  const user = await seedUser(s);
  const first = await login(s.deps, { ...creds, userAgent: 'Laptop', ...ctx });
  s.clock.advance(1000);
  const second = await login(s.deps, { ...creds, userAgent: 'Telefono', ...ctx });
  s.clock.advance(1000);
  return { s, user, first, second };
}

describe('login: límite de 2 sesiones activas', () => {
  it('con 0 y 1 sesiones activas no expulsa a nadie', async () => {
    const s = makeDeps({ maxActiveSessions: 2 });
    await seedUser(s);
    const first = await login(s.deps, { ...creds, ...ctx });
    s.clock.advance(1000);
    const second = await login(s.deps, { ...creds, ...ctx });
    expect(first.evictedSessions).toEqual([]);
    expect(second.evictedSessions).toEqual([]);
    expect(await s.sessions.listActive(first.user.id)).toHaveLength(2);
  });

  it('la tercera sesión cierra la más antigua e informa cuál (dispositivo y fecha)', async () => {
    const { s, user, first, second } = await twoSessions();
    const third = await login(s.deps, { ...creds, userAgent: 'Tablet', ...ctx });
    const sidFirst = claimsOf(first.accessToken).sid!;
    expect(third.evictedSessions).toEqual([
      { id: sidFirst, device: 'Laptop', createdAt: expect.any(Date) },
    ]);
    const active = (await s.sessions.listActive(user.id)).map((x) => x.sid).sort();
    expect(active).toEqual(
      [claimsOf(second.accessToken).sid!, claimsOf(third.accessToken).sid!].sort(),
    );
    expect(await s.sessions.exists(user.id, sidFirst)).toBe(false);
  });

  it('cierra en el historial la sesión expulsada con motivo limit_exceeded', async () => {
    const { s, first } = await twoSessions();
    await login(s.deps, { ...creds, ...ctx });
    const rec = s.sessionHistory.records.get(claimsOf(first.accessToken).sid!)!;
    expect(rec.endReason).toBe('limit_exceeded');
    expect(rec.endedAt).not.toBeNull();
  });

  it('registra el evento session_evicted con la sesión expulsada, sin datos sensibles', async () => {
    const { s, user, first } = await twoSessions();
    await login(s.deps, { ...creds, ...ctx });
    const [ev] = s.audit.ofType('session_evicted');
    expect(ev).toMatchObject({ userId: user.id, ip: ctx.ip, requestId: ctx.requestId });
    expect(ev!.metadata).toMatchObject({ evictedSessionId: claimsOf(first.accessToken).sid! });
    expect(JSON.stringify(ev)).not.toMatch(/token|password/i);
  });

  it('no afecta a las sesiones de otras cuentas', async () => {
    const { s } = await twoSessions();
    const other = await seedUser(s, { email: 'b@unsch.edu.pe' });
    await login(s.deps, { email: other.email, password: 'una-clave-larga-1', ...ctx });
    await login(s.deps, { ...creds, ...ctx });
    expect(await s.sessions.listActive(other.id)).toHaveLength(1);
  });

  it('la sesión expulsada no puede renovar: se le informa que se abrió otra (SESSION_EVICTED)', async () => {
    const { s, first } = await twoSessions();
    await login(s.deps, { ...creds, ...ctx });
    await expect(
      refresh(s.deps, { refreshToken: first.refreshToken, ...ctx }),
    ).rejects.toMatchObject({
      code: 'SESSION_EVICTED',
      message: expect.stringContaining('otro dispositivo'),
    });
  });

  it('una sesión cerrada con logout sigue dando SESSION_CLOSED, no SESSION_EVICTED', async () => {
    const { s, user, first } = await twoSessions();
    await logout(s.deps, { userId: user.id, sid: claimsOf(first.accessToken).sid!, ...ctx });
    await expect(
      refresh(s.deps, { refreshToken: first.refreshToken, ...ctx }),
    ).rejects.toMatchObject({
      code: 'SESSION_CLOSED',
    });
  });
});

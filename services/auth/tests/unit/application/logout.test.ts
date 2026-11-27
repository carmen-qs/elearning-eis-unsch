import { describe, expect, it } from 'vitest';
import { login } from '../../../src/application/use-cases/login.js';
import { logout } from '../../../src/application/use-cases/logout.js';
import { claimsOf, ctx, makeDeps, seedUser } from '../../support/deps.js';

async function loggedIn() {
  const s = makeDeps();
  const user = await seedUser(s, { verified: true });
  const res = await login(s.deps, { email: user.email, password: 'una-clave-larga-1', ...ctx });
  return { s, user, sid: claimsOf(res.accessToken).sid! };
}

describe('logout', () => {
  it('invalida la sesión de inmediato y cierra su historial con motivo logout', async () => {
    const { s, user, sid } = await loggedIn();
    await logout(s.deps, { userId: user.id, sid, ...ctx });
    expect(await s.sessions.exists(user.id, sid)).toBe(false);
    expect(s.sessionHistory.records.get(sid)).toMatchObject({ endReason: 'logout' });
    expect(s.sessionHistory.records.get(sid)!.endedAt).not.toBeNull();
  });

  it('registra el evento logout', async () => {
    const { s, user, sid } = await loggedIn();
    await logout(s.deps, { userId: user.id, sid, ...ctx });
    expect(s.audit.ofType('logout')[0]).toMatchObject({ userId: user.id });
  });

  it('solo cierra la sesión indicada, no las demás de la cuenta', async () => {
    const { s, user, sid } = await loggedIn();
    const other = await login(s.deps, { email: user.email, password: 'una-clave-larga-1', ...ctx });
    await logout(s.deps, { userId: user.id, sid, ...ctx });
    expect(await s.sessions.exists(user.id, claimsOf(other.accessToken).sid!)).toBe(true);
  });

  it('es idempotente: cerrar dos veces no falla', async () => {
    const { s, user, sid } = await loggedIn();
    await logout(s.deps, { userId: user.id, sid, ...ctx });
    await expect(logout(s.deps, { userId: user.id, sid, ...ctx })).resolves.toBeUndefined();
  });
});

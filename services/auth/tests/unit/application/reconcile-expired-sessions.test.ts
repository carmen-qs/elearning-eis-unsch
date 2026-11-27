import { describe, expect, it } from 'vitest';
import { login } from '../../../src/application/use-cases/login.js';
import { reconcileExpiredSessions } from '../../../src/application/use-cases/reconcile-expired-sessions.js';
import { claimsOf, ctx, makeDeps, seedUser } from '../../support/deps.js';

// data-model.md: sessions.end_reason = expired, sessions.ended_at
describe('reconcileExpiredSessions', () => {
  it('cierra con motivo expired las filas abiertas cuya sesión ya no existe en Redis', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    const res = await login(s.deps, { email: user.email, password: 'una-clave-larga-1', ...ctx });
    const sid = claimsOf(res.accessToken).sid!;
    await s.sessions.revoke(user.id, sid); // simula el vencimiento por TTL en Redis
    s.clock.advance(1000);
    await reconcileExpiredSessions(s.deps, user.id);
    const rec = s.sessionHistory.records.get(sid)!;
    expect(rec.endReason).toBe('expired');
    expect(rec.endedAt).toEqual(s.clock.now());
  });

  it('si la sesión fue expulsada por el límite (marca de expulsión), la cierra con limit_exceeded y no con expired', async () => {
    // Carrera: otro login arranca y concilia antes de que el que expulsó cierre la fila del historial.
    const s = makeDeps();
    const user = await seedUser(s);
    await s.sessionHistory.open({
      id: 'evicted-sid',
      userId: user.id,
      device: 'x',
      ip: '1.1.1.1',
      country: null,
      createdAt: s.clock.now(),
    });
    await s.sessionHistory.open({
      id: 'expired-sid',
      userId: user.id,
      device: 'x',
      ip: '1.1.1.1',
      country: null,
      createdAt: s.clock.now(),
    });
    s.sessions.evictedSids.add('evicted-sid');
    await reconcileExpiredSessions(s.deps, user.id);
    expect(s.sessionHistory.records.get('evicted-sid')!.endReason).toBe('limit_exceeded');
    expect(s.sessionHistory.records.get('expired-sid')!.endReason).toBe('expired');
  });

  it('no toca las sesiones que siguen vivas', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    const res = await login(s.deps, { email: user.email, password: 'una-clave-larga-1', ...ctx });
    const sid = claimsOf(res.accessToken).sid!;
    await reconcileExpiredSessions(s.deps, user.id);
    expect(s.sessionHistory.records.get(sid)).toMatchObject({ endedAt: null, endReason: null });
  });

  it('no sobrescribe sesiones ya cerradas con otro motivo', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    const res = await login(s.deps, { email: user.email, password: 'una-clave-larga-1', ...ctx });
    const sid = claimsOf(res.accessToken).sid!;
    await s.sessionHistory.close([sid], 'logout', s.clock.now());
    await s.sessions.revoke(user.id, sid);
    await reconcileExpiredSessions(s.deps, user.id);
    expect(s.sessionHistory.records.get(sid)!.endReason).toBe('logout');
  });

  it('solo concilia las sesiones de la cuenta indicada', async () => {
    const s = makeDeps();
    const a = await seedUser(s);
    const b = await seedUser(s, { email: 'b@unsch.edu.pe' });
    const resB = await login(s.deps, { email: b.email, password: 'una-clave-larga-1', ...ctx });
    const sidB = claimsOf(resB.accessToken).sid!;
    await s.sessions.revoke(b.id, sidB);
    await reconcileExpiredSessions(s.deps, a.id);
    expect(s.sessionHistory.records.get(sidB)!.endedAt).toBeNull();
  });
});

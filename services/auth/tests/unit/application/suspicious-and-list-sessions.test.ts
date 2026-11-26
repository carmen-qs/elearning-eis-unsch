import { describe, expect, it } from 'vitest';
import { listSessions } from '../../../src/application/use-cases/list-sessions.js';
import { login } from '../../../src/application/use-cases/login.js';
import { FakeGeoLocator } from '../../support/fakes/index.js';
import { makeDeps, seedDirectorUser, seedUser } from '../../support/deps.js';

const PE = '190.116.0.1';
const US = '8.8.8.8';
const geo = () => new FakeGeoLocator({ [PE]: 'PE', [US]: 'US', '10.0.0.5': null });
const creds = { email: 'ana@unsch.edu.pe', password: 'una-clave-larga-1' };
const from = (ip: string) => ({ ...creds, requestId: 'r', ip });

describe('login: acceso sospechoso (US6)', () => {
  it('dos sesiones desde países distintos en menos de 1 h quedan marcadas, sin bloquear al usuario', async () => {
    const s = makeDeps({ geo: geo(), maxActiveSessions: 2 });
    const ana = await seedUser(s);
    const first = await login(s.deps, from(PE));
    s.clock.advance(20 * 60_000);
    const second = await login(s.deps, from(US)); // no lanza: no se bloquea

    expect(second.accessToken).toBeDefined();
    const active = await s.sessions.listActive(ana.id);
    expect(active).toHaveLength(2);
    expect(active.every((a) => a.suspicious)).toBe(true);

    const rows = [...s.sessionHistory.records.values()];
    expect(rows.every((r) => r.suspicious && r.suspiciousAt)).toBe(true);
    expect(rows.map((r) => r.country).sort()).toEqual(['PE', 'US']);

    const events = s.audit.ofType('session_suspicious');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      userId: ana.id,
      ip: US,
      metadata: { countries: 'US,PE' },
    });
    expect(first.refreshToken).toBeDefined();
  });

  it('el mismo país, o más de 1 h de diferencia, no marca', async () => {
    const s = makeDeps({ geo: geo(), maxActiveSessions: 2 });
    await seedUser(s);
    await login(s.deps, from(PE));
    await login(s.deps, from(PE));
    expect(s.audit.ofType('session_suspicious')).toHaveLength(0);

    const s2 = makeDeps({ geo: geo(), maxActiveSessions: 2 });
    await seedUser(s2);
    await login(s2.deps, from(PE));
    s2.clock.advance(2 * 3600_000);
    await login(s2.deps, from(US));
    expect(s2.audit.ofType('session_suspicious')).toHaveLength(0);
  });

  it('una IP privada o desconocida no marca', async () => {
    const s = makeDeps({ geo: geo(), maxActiveSessions: 2 });
    await seedUser(s);
    await login(s.deps, from(PE));
    await login(s.deps, from('10.0.0.5'));
    expect(s.audit.ofType('session_suspicious')).toHaveLength(0);
    expect([...s.sessionHistory.records.values()].some((r) => r.suspicious)).toBe(false);
  });

  it('una sesión ya expulsada por el límite no cuenta para la comparación', async () => {
    const s = makeDeps({ geo: geo(), maxActiveSessions: 2 });
    await seedUser(s);
    await login(s.deps, from(US)); // será expulsada por la tercera
    await login(s.deps, from(PE)); // marca con US
    s.audit.events.length = 0;
    await login(s.deps, from(PE)); // expulsa a US: ya no hay conflicto
    expect(s.audit.ofType('session_suspicious')).toHaveLength(0);
  });

  it('la ventana configurada en las dependencias se respeta', async () => {
    const s = makeDeps({ geo: geo(), maxActiveSessions: 2, suspiciousWindowMs: 5 * 60_000 });
    await seedUser(s);
    await login(s.deps, from(PE));
    s.clock.advance(10 * 60_000);
    await login(s.deps, from(US));
    expect(s.audit.ofType('session_suspicious')).toHaveLength(0);
  });
});

describe('list-sessions', () => {
  async function setup() {
    const s = makeDeps({ geo: geo(), maxActiveSessions: 2 });
    const dir = await seedDirectorUser(s);
    const ana = await seedUser(s);
    return { s, dir, ana };
  }

  it('solo la Dirección puede listar (FORBIDDEN para los demás)', async () => {
    const { s, ana } = await setup();
    await expect(
      listSessions(s.deps, { actorId: ana.id, userId: ana.id, limit: 20 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('cuenta inexistente → NOT_FOUND', async () => {
    const { s, dir } = await setup();
    await expect(
      listSessions(s.deps, { actorId: dir.id, userId: crypto.randomUUID(), limit: 20 }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('muestra dispositivo, IP, país, fechas y marca, de la más reciente a la más antigua', async () => {
    const { s, dir, ana } = await setup();
    await login(s.deps, { ...from(PE), deviceName: 'Laptop' });
    s.clock.advance(60_000);
    await login(s.deps, { ...from(US), deviceName: 'Teléfono' });
    const page = await listSessions(s.deps, { actorId: dir.id, userId: ana.id, limit: 20 });
    expect(page.items.map((i) => i.device)).toEqual(['Teléfono', 'Laptop']);
    expect(page.items[0]).toMatchObject({ ip: US, country: 'US', suspicious: true, endedAt: null });
  });

  it('pagina por cursor', async () => {
    const { s, dir, ana } = await setup();
    for (let i = 0; i < 3; i++) {
      s.clock.advance(60_000);
      await login(s.deps, from(PE));
    }
    const p1 = await listSessions(s.deps, { actorId: dir.id, userId: ana.id, limit: 2 });
    expect(p1.items).toHaveLength(2);
    const p2 = await listSessions(s.deps, {
      actorId: dir.id,
      userId: ana.id,
      limit: 2,
      cursor: p1.nextCursor!,
    });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
  });

  it('antes de listar concilia las sesiones caducadas en Redis', async () => {
    const { s, dir, ana } = await setup();
    const out = await login(s.deps, from(PE));
    const [open] = [...s.sessionHistory.records.values()];
    await s.sessions.revoke(ana.id, open!.id); // desaparece de Redis sin cerrar el historial
    expect(out.accessToken).toBeDefined();
    const page = await listSessions(s.deps, { actorId: dir.id, userId: ana.id, limit: 20 });
    expect(page.items[0]).toMatchObject({ endReason: 'expired' });
  });
});

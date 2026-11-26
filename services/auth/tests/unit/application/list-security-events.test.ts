import { describe, expect, it } from 'vitest';
import { listSecurityEvents } from '../../../src/application/use-cases/list-security-events.js';
import { ctx, makeDeps, seedDirectorUser, seedUser } from '../../support/deps.js';

async function setup() {
  const s = makeDeps();
  const dir = await seedDirectorUser(s);
  const ana = await seedUser(s);
  const luis = await seedUser(s, { email: 'luis@unsch.edu.pe' });
  const rec = async (type: 'login_ok' | 'login_failed' | 'logout', userId: string) => {
    s.clock.advance(60_000);
    await s.deps.audit.record({ type, userId, ip: ctx.ip, requestId: 'r' });
  };
  await rec('login_ok', ana.id);
  await rec('login_failed', ana.id);
  await rec('login_ok', luis.id);
  await rec('logout', ana.id);
  return { s, dir, ana, luis };
}

describe('list-security-events', () => {
  it('solo la Dirección puede consultar (FORBIDDEN para estudiante y docente)', async () => {
    const { s, ana } = await setup();
    await expect(listSecurityEvents(s.deps, { actorId: ana.id, limit: 20 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    ana.role = 'teacher';
    await expect(listSecurityEvents(s.deps, { actorId: ana.id, limit: 20 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('filtra por usuario, por tipo y por rango de fechas, combinados', async () => {
    const { s, dir, ana } = await setup();
    const byUser = await listSecurityEvents(s.deps, { actorId: dir.id, userId: ana.id, limit: 20 });
    expect(byUser.items).toHaveLength(3);
    const byType = await listSecurityEvents(s.deps, {
      actorId: dir.id,
      type: 'login_ok',
      limit: 20,
    });
    expect(byType.items).toHaveLength(2);
    const both = await listSecurityEvents(s.deps, {
      actorId: dir.id,
      userId: ana.id,
      type: 'login_ok',
      limit: 20,
    });
    expect(both.items).toHaveLength(1);
    const first = s.audit.events[0]!.createdAt;
    const range = await listSecurityEvents(s.deps, {
      actorId: dir.id,
      from: new Date(first.getTime() + 60_000),
      to: new Date(first.getTime() + 120_000),
      limit: 20,
    });
    expect(range.items.map((e) => e.type)).toEqual(['login_ok', 'login_failed']);
  });

  it('pagina por cursor, del más reciente al más antiguo', async () => {
    const { s, dir } = await setup();
    const p1 = await listSecurityEvents(s.deps, { actorId: dir.id, limit: 3 });
    expect(p1.items).toHaveLength(3);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await listSecurityEvents(s.deps, {
      actorId: dir.id,
      limit: 3,
      cursor: p1.nextCursor!,
    });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
  });

  it('rechaza un rango de fechas invertido con VALIDATION_ERROR', async () => {
    const { s, dir } = await setup();
    await expect(
      listSecurityEvents(s.deps, {
        actorId: dir.id,
        from: new Date('2026-02-01'),
        to: new Date('2026-01-01'),
        limit: 20,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

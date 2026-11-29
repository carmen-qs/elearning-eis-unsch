import { describe, expect, it, vi } from 'vitest';
import { login } from '../../../src/application/use-cases/login.js';
import { decodeRefreshToken } from '../../../src/domain/session.js';
import { claimsOf, ctx, makeDeps, seedUser } from '../../support/deps.js';

const input = {
  email: 'ana@unsch.edu.pe',
  password: 'una-clave-larga-1',
  userAgent: 'TestAgent/1.0',
  ...ctx,
};

describe('login', () => {
  it('con credenciales correctas devuelve token de acceso, refresh y la cuenta', async () => {
    const s = makeDeps();
    const user = await seedUser(s, { verified: true });
    const res = await login(s.deps, input);
    expect(res.user.id).toBe(user.id);
    expect(res.expiresIn).toBe(900);
    expect(res.evictedSessions).toEqual([]);
    const claims = claimsOf(res.accessToken);
    expect(claims).toMatchObject({ sub: user.id, role: 'student', ev: true });
    const refresh = decodeRefreshToken(res.refreshToken)!;
    expect(refresh).toMatchObject({ userId: user.id, sid: claims.sid });
  });

  it('el token de acceso lleva el nombre de la cuenta en el claim name', async () => {
    const s = makeDeps();
    const user = await seedUser(s, { verified: true });
    const res = await login(s.deps, input);
    expect(claimsOf(res.accessToken).name).toBe(user.name);
  });

  it('el claim ev es false mientras el correo no esté verificado', async () => {
    const s = makeDeps();
    await seedUser(s, { verified: false });
    expect(claimsOf((await login(s.deps, input)).accessToken).ev).toBe(false);
  });

  it('acepta el correo con otra capitalización y espacios', async () => {
    const s = makeDeps();
    await seedUser(s);
    await expect(login(s.deps, { ...input, email: '  ANA@unsch.EDU.pe ' })).resolves.toBeDefined();
  });

  it('registra la sesión activa y su historial con dispositivo, IP y país', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    const res = await login(s.deps, { ...input, deviceName: 'Laptop de Ana' });
    const sid = claimsOf(res.accessToken).sid!;
    expect(await s.sessions.exists(user.id, sid)).toBe(true);
    const hist = s.sessionHistory.records.get(sid)!;
    expect(hist).toMatchObject({
      userId: user.id,
      device: 'Laptop de Ana',
      ip: ctx.ip,
      country: 'PE',
      endedAt: null,
    });
  });

  it('guarda solo el hash del refresh token en la sesión', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    const res = await login(s.deps, input);
    const { sid, token } = decodeRefreshToken(res.refreshToken)!;
    const stored = (await s.sessions.get(user.id, sid))!;
    expect(stored.refreshHash).toBe(s.deps.opaque.hash(token));
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('registra login_ok', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    await login(s.deps, input);
    expect(s.audit.ofType('login_ok')[0]).toMatchObject({
      userId: user.id,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
  });

  it('contraseña incorrecta y cuenta inexistente dan el mismo error genérico', async () => {
    const s = makeDeps();
    await seedUser(s);
    const wrong = await login(s.deps, { ...input, password: 'otra-clave-larga' }).catch((e) => e);
    const unknown = await login(s.deps, { ...input, email: 'nadie@x.pe' }).catch((e) => e);
    expect(wrong).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      message: 'Correo o contraseña incorrectos',
    });
    expect(unknown.code).toBe(wrong.code);
    expect(unknown.message).toBe(wrong.message);
  });

  it('un fallo no crea sesión y registra login_failed sin contraseñas', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    await login(s.deps, { ...input, password: 'otra-clave-larga' }).catch(() => undefined);
    await login(s.deps, { ...input, email: 'nadie@x.pe' }).catch(() => undefined);
    expect(await s.sessions.listActive(user.id)).toHaveLength(0);
    const events = s.audit.ofType('login_failed');
    expect(events).toHaveLength(2);
    expect(events[0]!.userId).toBe(user.id);
    expect(events[1]!.userId).toBeNull();
    expect(JSON.stringify(events)).not.toContain('otra-clave-larga');
  });

  it('con cuenta inexistente igual calcula un hash (misma duración, sin enumeración por tiempo)', async () => {
    const s = makeDeps();
    const spy = vi.spyOn(s.deps.hasher, 'hash');
    await login(s.deps, { ...input, email: 'nadie@x.pe' }).catch(() => undefined);
    expect(spy).toHaveBeenCalledOnce();
  });

  it('antes de abrir la sesión concilia las sesiones expiradas de la cuenta', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    await s.sessionHistory.open({
      id: 'old-sid',
      userId: user.id,
      device: 'x',
      ip: '1.1.1.1',
      country: null,
      createdAt: s.clock.now(),
    });
    await login(s.deps, input);
    expect(s.sessionHistory.records.get('old-sid')).toMatchObject({ endReason: 'expired' });
  });
});

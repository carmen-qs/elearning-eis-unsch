import { describe, expect, it } from 'vitest';
import { login } from '../../../src/application/use-cases/login.js';
import { refresh } from '../../../src/application/use-cases/refresh.js';
import { claimsOf, ctx, makeDeps, seedUser } from '../../support/deps.js';

async function loggedIn(verified = false) {
  const s = makeDeps();
  const user = await seedUser(s, { verified });
  const res = await login(s.deps, { email: user.email, password: 'una-clave-larga-1', ...ctx });
  return { s, user, res, sid: claimsOf(res.accessToken).sid! };
}

describe('refresh', () => {
  it('rota el refresh token y emite un nuevo token de acceso', async () => {
    const { s, res, sid } = await loggedIn();
    const next = await refresh(s.deps, { refreshToken: res.refreshToken, ...ctx });
    expect(next.refreshToken).not.toBe(res.refreshToken);
    expect(next.expiresIn).toBe(900);
    expect(claimsOf(next.accessToken).sid).toBe(sid);
  });

  it('el nuevo token de acceso conserva el nombre de la cuenta en el claim name', async () => {
    const { s, user, res } = await loggedIn();
    const next = await refresh(s.deps, { refreshToken: res.refreshToken, ...ctx });
    expect(claimsOf(next.accessToken).name).toBe(user.name);
  });

  it('el nuevo refresh token también puede rotarse', async () => {
    const { s, res } = await loggedIn();
    const a = await refresh(s.deps, { refreshToken: res.refreshToken, ...ctx });
    await expect(refresh(s.deps, { refreshToken: a.refreshToken, ...ctx })).resolves.toBeDefined();
  });

  it('reutilizar un refresh ya rotado cierra la sesión y registra token_reuse', async () => {
    const { s, user, res, sid } = await loggedIn();
    const a = await refresh(s.deps, { refreshToken: res.refreshToken, ...ctx });
    s.clock.advance(11_000); // fuera de la ventana de gracia de 10 s
    await expect(refresh(s.deps, { refreshToken: res.refreshToken, ...ctx })).rejects.toMatchObject(
      { code: 'TOKEN_REUSED' },
    );
    expect(await s.sessions.exists(user.id, sid)).toBe(false);
    expect(s.sessionHistory.records.get(sid)).toMatchObject({ endReason: 'token_reuse' });
    expect(s.audit.ofType('token_reuse')).toHaveLength(1);
    // el refresh legítimo más reciente tampoco sirve ya
    await expect(refresh(s.deps, { refreshToken: a.refreshToken, ...ctx })).rejects.toMatchObject({
      code: 'SESSION_CLOSED',
    });
  });

  it('una rotación concurrente dentro de la ventana de gracia emite acceso sin rotar ni cerrar la sesión', async () => {
    const { s, user, res, sid } = await loggedIn();
    const first = await refresh(s.deps, { refreshToken: res.refreshToken, ...ctx });
    s.clock.advance(3_000);
    const second = await refresh(s.deps, { refreshToken: res.refreshToken, ...ctx });
    expect(second.accessToken).toBeTruthy();
    expect(second.refreshToken).toBeUndefined(); // la cookie ya viaja en la primera respuesta
    expect(await s.sessions.exists(user.id, sid)).toBe(true);
    expect(s.audit.ofType('token_reuse')).toHaveLength(0);
    // el token vigente sigue siendo el de la primera rotación
    await expect(
      refresh(s.deps, { refreshToken: first.refreshToken!, ...ctx }),
    ).resolves.toBeDefined();
  });

  it('la gracia vence a los 10 s: pasado ese tiempo la reutilización cierra la sesión', async () => {
    const { s, res } = await loggedIn();
    await refresh(s.deps, { refreshToken: res.refreshToken, ...ctx });
    s.clock.advance(10_000);
    await expect(
      refresh(s.deps, { refreshToken: res.refreshToken, ...ctx }),
    ).resolves.toBeDefined();
    s.clock.advance(1);
    await expect(refresh(s.deps, { refreshToken: res.refreshToken, ...ctx })).rejects.toMatchObject(
      {
        code: 'TOKEN_REUSED',
      },
    );
  });

  it('refleja el correo verificado después de la verificación (claim ev)', async () => {
    const { s, user, res } = await loggedIn(false);
    await s.users.markEmailVerified(user.id, s.clock.now());
    const next = await refresh(s.deps, { refreshToken: res.refreshToken, ...ctx });
    expect(claimsOf(next.accessToken).ev).toBe(true);
  });

  it('rechaza un refresh ausente o con formato inválido', async () => {
    const { s } = await loggedIn();
    await expect(refresh(s.deps, { refreshToken: undefined, ...ctx })).rejects.toMatchObject({
      code: 'SESSION_CLOSED',
    });
    await expect(refresh(s.deps, { refreshToken: 'basura', ...ctx })).rejects.toMatchObject({
      code: 'SESSION_CLOSED',
    });
  });

  it('rechaza una sesión inexistente o ya cerrada', async () => {
    const { s, res } = await loggedIn();
    const claims = claimsOf(res.accessToken);
    await s.sessions.revoke(claims.sub!, claims.sid!);
    await expect(refresh(s.deps, { refreshToken: res.refreshToken, ...ctx })).rejects.toMatchObject(
      { code: 'SESSION_CLOSED' },
    );
  });

  it('rechaza un token que no corresponde a la sesión (hash distinto) sin cerrarla', async () => {
    const { s, user, res, sid } = await loggedIn();
    const forged = res.refreshToken.replace(/\.[^.]+$/, '.' + 'x'.repeat(43));
    await expect(refresh(s.deps, { refreshToken: forged, ...ctx })).rejects.toMatchObject({
      code: 'SESSION_CLOSED',
    });
    expect(await s.sessions.exists(user.id, sid)).toBe(true);
  });
});

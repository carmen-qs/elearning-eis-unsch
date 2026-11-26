import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

const creds = { email: 'ana@unsch.edu.pe', password: 'una-clave-larga-1' };
const newPassword = 'nueva-clave-segura-2';

async function mails(type: string) {
  const entries = await h.redis.xrange('notifications:email', '-', '+');
  return entries
    .map(
      ([, f]) =>
        Object.fromEntries(
          f.reduce<string[][]>((acc, v, i) => (i % 2 ? acc : [...acc, [v, f[i + 1]!]]), []),
        ) as Record<string, string>,
    )
    .filter((m) => m['type'] === type);
}
const tokenFrom = (m: Record<string, string>) => new URL(m['link']!).searchParams.get('token')!;
const cookieOf = (res: request.Response) =>
  (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refresh_token='))!;

async function registered() {
  await request(h.app)
    .post('/register')
    .send({ name: 'Ana', ...creds })
    .expect(201);
}
async function requestReset() {
  await request(h.app).post('/password/forgot').send({ email: creds.email }).expect(202);
  const all = await mails('reset_password');
  return tokenFrom(all[all.length - 1]!);
}

describe('POST /password/forgot', () => {
  it('202: publica el evento reset_password (es) y guarda solo el hash del token', async () => {
    await registered();
    const res = await request(h.app).post('/password/forgot').send({ email: creds.email });
    expect(res.status).toBe(202);
    const [mail] = await mails('reset_password');
    expect(mail).toMatchObject({ to: creds.email, locale: 'es', name: 'Ana' });
    const rows = await h.db.write.emailToken.findMany({ where: { type: 'reset_password' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toBe(tokenFrom(mail!));
    expect(
      await h.db.write.securityEvent.count({ where: { type: 'password_reset_requested' } }),
    ).toBe(1);
  });

  it('202 idéntico para un correo inexistente, sin enviar nada', async () => {
    await registered();
    const known = await request(h.app).post('/password/forgot').send({ email: creds.email });
    const unknown = await request(h.app).post('/password/forgot').send({ email: 'nadie@x.pe' });
    expect(unknown.status).toBe(known.status);
    expect(unknown.text).toBe(known.text);
    expect(await mails('reset_password')).toHaveLength(1);
  });

  it('400: correo inválido', async () => {
    await request(h.app).post('/password/forgot').send({ email: 'x' }).expect(400);
    await request(h.app).post('/password/forgot').send({}).expect(400);
  });

  it('429 con Retry-After a partir de la cuarta solicitud en una hora', async () => {
    await registered();
    for (let i = 0; i < 3; i++)
      await request(h.app).post('/password/forgot').send({ email: creds.email }).expect(202);
    const res = await request(h.app).post('/password/forgot').send({ email: creds.email });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('POST /password/reset', () => {
  it('204: cambia la contraseña; solo sirve la nueva', async () => {
    await registered();
    const token = await requestReset();
    await request(h.app).post('/password/reset').send({ token, password: newPassword }).expect(204);
    await request(h.app).post('/login').send(creds).expect(401);
    await request(h.app)
      .post('/login')
      .send({ email: creds.email, password: newPassword })
      .expect(200);
    const user = await h.db.write.user.findFirstOrThrow();
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await h.db.write.securityEvent.count({ where: { type: 'password_reset_done' } })).toBe(
      1,
    );
  });

  it('cierra todas las sesiones previas: token de acceso, refresh e historial', async () => {
    await registered();
    const login = await request(h.app).post('/login').send(creds).expect(200);
    const login2 = await request(h.app).post('/login').send(creds).expect(200);
    const refreshCookie = cookieOf(login).split(';')[0]!;
    const token = await requestReset();
    await request(h.app).post('/password/reset').send({ token, password: newPassword }).expect(204);

    for (const l of [login, login2]) {
      const me = await request(h.app)
        .get('/me')
        .set('Authorization', `Bearer ${l.body.accessToken}`);
      expect(me.status).toBe(401);
      expect(me.body.error.code).toBe('SESSION_CLOSED');
    }
    const refresh = await request(h.app).post('/refresh').set('Cookie', refreshCookie);
    expect(refresh.status).toBe(401);
    const rows = await h.db.write.session.findMany({ where: { userId: login.body.user.id } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.endReason === 'password_reset' && r.endedAt !== null)).toBe(true);
  });

  it('410: el token es de un solo uso', async () => {
    await registered();
    const token = await requestReset();
    await request(h.app).post('/password/reset').send({ token, password: newPassword }).expect(204);
    const res = await request(h.app)
      .post('/password/reset')
      .send({ token, password: 'otra-clave-larga-3' });
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
    expect(res.body.error.message).toContain('ya fue usado');
  });

  it('410: token vencido (1 h) y token desconocido', async () => {
    await registered();
    const token = await requestReset();
    await h.db.write.emailToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await request(h.app)
      .post('/password/reset')
      .send({ token, password: newPassword });
    expect(expired.status).toBe(410);
    expect(expired.body.error.message).toContain('venció');
    await request(h.app)
      .post('/password/reset')
      .send({ token: 'x'.repeat(43), password: newPassword })
      .expect(410);
  });

  it('410: un token de verificación de correo no sirve para recuperar la contraseña', async () => {
    await registered();
    const verification = (await mails('verify_email'))[0]!;
    await request(h.app)
      .post('/password/reset')
      .send({ token: tokenFrom(verification), password: newPassword })
      .expect(410);
  });

  it('400: contraseña débil o cuerpo inválido, y el token sigue siendo utilizable', async () => {
    await registered();
    const token = await requestReset();
    const weak = await request(h.app).post('/password/reset').send({ token, password: 'corta' });
    expect(weak.status).toBe(400);
    expect(JSON.stringify(weak.body)).not.toMatch(/Invalid input|expected|received/i);
    await request(h.app).post('/password/reset').send({ password: newPassword }).expect(400);
    await request(h.app)
      .post('/password/reset')
      .send({ token: 'corto', password: newPassword })
      .expect(400);
    await request(h.app).post('/password/reset').send({ token, password: newPassword }).expect(204);
  });
});

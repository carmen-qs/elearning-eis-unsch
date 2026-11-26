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

const valid = { name: 'Ana Pérez', email: 'Ana@UNSCH.edu.pe', password: 'una-clave-larga-1' };

async function mails() {
  const entries = await h.redis.xrange('notifications:email', '-', '+');
  return entries.map(([, f]) => {
    const o: Record<string, string> = {};
    for (let i = 0; i < f.length; i += 2) o[f[i]!] = f[i + 1]!;
    return o;
  });
}
const tokenFrom = (m: Record<string, string>) => new URL(m['link']!).searchParams.get('token')!;

describe('POST /register', () => {
  it('201: crea una cuenta student sin verificar y no expone el hash', async () => {
    const res = await request(h.app).post('/register').send(valid);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: 'Ana Pérez',
      email: 'ana@unsch.edu.pe',
      role: 'student',
      emailVerified: false,
    });
    expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);
    const row = await h.db.write.user.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('publica el evento de correo (idioma es) en el stream y guarda solo el hash del token', async () => {
    await request(h.app).post('/register').send(valid).expect(201);
    const [mail] = await mails();
    expect(mail).toMatchObject({
      type: 'verify_email',
      to: 'ana@unsch.edu.pe',
      name: 'Ana Pérez',
      locale: 'es',
    });
    const token = tokenFrom(mail!);
    const rows = await h.db.write.emailToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toBe(token);
    expect(rows[0]!.type).toBe('verify_email');
  });

  it('409: correo repetido con otra capitalización', async () => {
    await request(h.app).post('/register').send(valid).expect(201);
    const res = await request(h.app)
      .post('/register')
      .send({ ...valid, email: ' ANA@unsch.edu.pe' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_IN_USE');
  });

  it('400: entradas inválidas con mensajes en español', async () => {
    for (const bad of [
      { ...valid, email: 'no-es-correo' },
      { ...valid, password: 'corta' },
      { ...valid, name: '   ' },
      { ...valid, name: 'a'.repeat(121) },
      { email: valid.email },
    ]) {
      const res = await request(h.app).post('/register').send(bad);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.message).toMatch(/válid/);
    }
  });

  it('registra el evento de seguridad register sin datos sensibles', async () => {
    const res = await request(h.app).post('/register').send(valid).set('X-Request-Id', 'rid-reg');
    const ev = await h.db.write.securityEvent.findFirstOrThrow({ where: { type: 'register' } });
    expect(ev).toMatchObject({ userId: res.body.id, requestId: 'rid-reg' });
    expect(JSON.stringify(ev.metadata)).not.toMatch(/password|token/i);
  });
});

describe('POST /verify-email', () => {
  async function registerAndToken() {
    await request(h.app).post('/register').send(valid).expect(201);
    const all = await mails();
    return tokenFrom(all[all.length - 1]!);
  }

  it('204: verifica el correo y audita email_verified', async () => {
    const token = await registerAndToken();
    await request(h.app).post('/verify-email').send({ token }).expect(204);
    const user = await h.db.write.user.findFirstOrThrow();
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(await h.db.write.securityEvent.count({ where: { type: 'email_verified' } })).toBe(1);
  });

  it('410: el token es de un solo uso', async () => {
    const token = await registerAndToken();
    await request(h.app).post('/verify-email').send({ token }).expect(204);
    const res = await request(h.app).post('/verify-email').send({ token });
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
    expect(res.body.error.message).toContain('ya fue usado');
  });

  it('410: token vencido', async () => {
    const token = await registerAndToken();
    await h.db.write.emailToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await request(h.app).post('/verify-email').send({ token });
    expect(res.status).toBe(410);
    expect(res.body.error.message).toContain('venció');
  });

  it('410: token desconocido y 400: token ausente o demasiado corto', async () => {
    await request(h.app)
      .post('/verify-email')
      .send({ token: 'x'.repeat(43) })
      .expect(410);
    await request(h.app).post('/verify-email').send({}).expect(400);
    await request(h.app).post('/verify-email').send({ token: 'corto' }).expect(400);
  });
});

describe('POST /verify-email/resend', () => {
  it('202: reenvía el correo e invalida el token anterior', async () => {
    await request(h.app).post('/register').send(valid).expect(201);
    await request(h.app).post('/verify-email/resend').send({ email: valid.email }).expect(202);
    const all = await mails();
    expect(all).toHaveLength(2);
    await request(h.app)
      .post('/verify-email')
      .send({ token: tokenFrom(all[0]!) })
      .expect(410);
    await request(h.app)
      .post('/verify-email')
      .send({ token: tokenFrom(all[1]!) })
      .expect(204);
  });

  it('202 también para un correo inexistente, sin enviar nada', async () => {
    await request(h.app).post('/verify-email/resend').send({ email: 'nadie@x.pe' }).expect(202);
    expect(await mails()).toHaveLength(0);
  });

  it('400: correo inválido', async () => {
    await request(h.app).post('/verify-email/resend').send({ email: 'x' }).expect(400);
  });

  it('429 con Retry-After a partir del cuarto reenvío en una hora', async () => {
    await request(h.app).post('/register').send(valid).expect(201);
    for (let i = 0; i < 3; i++)
      await request(h.app).post('/verify-email/resend').send({ email: valid.email }).expect(202);
    const res = await request(h.app).post('/verify-email/resend').send({ email: valid.email });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});

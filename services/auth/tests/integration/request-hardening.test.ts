import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/http/app.js';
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
const register = (email = creds.email) =>
  request(h.app).post('/register').send({ name: 'Ana', email, password: creds.password });

describe('IP del cliente: una cabecera X-Forwarded-For falsificada no cambia la IP usada', () => {
  // nginx sobrescribe X-Forwarded-For con la IP real; aquí se simula el último salto de confianza.
  it('el historial de sesiones guarda la IP del último salto de confianza, no la falsificada', async () => {
    await register();
    const res = await request(h.app)
      .post('/login')
      .set('X-Forwarded-For', '6.6.6.6, 203.0.113.9')
      .send(creds)
      .expect(200);
    const row = await h.db.write.session.findFirstOrThrow({ where: { userId: res.body.user.id } });
    expect(row.ip).toBe('203.0.113.9');
    const ev = await h.db.write.securityEvent.findFirstOrThrow({ where: { type: 'login_ok' } });
    expect(ev.ip).toBe('203.0.113.9');
  });

  it('el límite por IP no se evade rotando la cabecera falsificada', async () => {
    // 3 correos distintos desde la misma IP real: el 4.º supera el límite de 3 por hora de esa IP.
    for (let i = 0; i < 3; i++) {
      await request(h.app)
        .post('/verify-email/resend')
        .set('X-Forwarded-For', `10.0.0.${i}, 203.0.113.9`)
        .send({ email: `u${i}@x.pe` })
        .expect(202);
    }
    const res = await request(h.app)
      .post('/verify-email/resend')
      .set('X-Forwarded-For', '10.9.9.9, 203.0.113.9')
      .send({ email: 'otro@x.pe' });
    expect(res.status).toBe(429);
    // otra IP real sí tiene su propio cupo
    await request(h.app)
      .post('/verify-email/resend')
      .set('X-Forwarded-For', '6.6.6.6, 198.51.100.4')
      .send({ email: 'otro@x.pe' })
      .expect(202);
  });

  it('un valor que no es una IP no provoca 500: el login responde 401 y el fallo queda auditado', async () => {
    await register();
    const res = await request(h.app)
      .post('/login')
      .set('X-Forwarded-For', 'abc')
      .send({ ...creds, password: 'otra-clave-larga' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    const ev = await h.db.write.securityEvent.findFirstOrThrow({ where: { type: 'login_failed' } });
    expect(ev.ip).toBe('0.0.0.0');
    await register('b@unsch.edu.pe').set('X-Forwarded-For', "x'; DROP").expect(201);
  });

  it('con TRUSTED_PROXY_HOPS=0 se ignora X-Forwarded-For y se usa la conexión directa', async () => {
    const direct = createApp({
      ...h.container,
      config: { ...h.container.config, trustedProxyHops: 0 },
    });
    await request(direct)
      .post('/register')
      .send({ name: 'Ana', ...creds })
      .expect(201);
    const res = await request(direct)
      .post('/login')
      .set('X-Forwarded-For', '203.0.113.9')
      .send(creds)
      .expect(200);
    const row = await h.db.write.session.findFirstOrThrow({ where: { userId: res.body.user.id } });
    expect(row.ip).not.toBe('203.0.113.9');
    expect(row.ip).toMatch(/127\.0\.0\.1|::1/);
  });
});

describe('cabeceras de seguridad (hallazgo 10)', () => {
  it('las respuestas con tokens llevan Cache-Control: no-store y nosniff', async () => {
    await register();
    const login = await request(h.app).post('/login').send(creds).expect(200);
    const refresh = await request(h.app)
      .post('/refresh')
      .set(
        'Cookie',
        (login.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]!),
      )
      .expect(200);
    const me = await request(h.app)
      .get('/me')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200);
    for (const res of [login, refresh, me]) {
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['pragma']).toBe('no-cache');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    }
  });

  it('también en los errores, y nosniff en cualquier ruta', async () => {
    const bad = await request(h.app).post('/login').send({ email: 'x@y.pe', password: 'x' });
    expect(bad.status).toBe(401);
    expect(bad.headers['cache-control']).toBe('no-store');
    const health = await request(h.app).get('/health').expect(200);
    expect(health.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('cuerpo de la petición', () => {
  it('JSON malformado responde 400 INVALID_JSON', async () => {
    const res = await request(h.app)
      .post('/register')
      .set('Content-Type', 'application/json')
      .send('{"a":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('cuerpo mayor de 10 kB responde 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await request(h.app)
      .post('/register')
      .send({ name: 'x'.repeat(20_000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('validación', () => {
  it('los detalles de validación están en español', async () => {
    const res = await request(h.app)
      .post('/login')
      .send({ email: 'a@b.pe', password: 'x', deviceName: 5 });
    expect(res.status).toBe(400);
    const motivos = (res.body.error.details as Array<{ motivo: string }>)
      .map((d) => d.motivo)
      .join(' ');
    expect(motivos).not.toMatch(/Invalid input|expected|received/i);
    const empty = await request(h.app)
      .post('/login')
      .set('Content-Type', 'application/json')
      .send('{}');
    expect(JSON.stringify(empty.body)).not.toMatch(/Invalid input|expected|received/i);
  });

  it('asignación masiva: role, emailVerifiedAt e id enviados en el registro se ignoran', async () => {
    const res = await request(h.app)
      .post('/register')
      .send({
        name: 'Ana',
        ...creds,
        role: 'director',
        emailVerifiedAt: '2020-01-01T00:00:00Z',
        id: '00000000-0000-4000-8000-000000000000',
      })
      .expect(201);
    expect(res.body).toMatchObject({ role: 'student', emailVerified: false });
    expect(res.body.id).not.toBe('00000000-0000-4000-8000-000000000000');
    const row = await h.db.write.user.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row).toMatchObject({ role: 'student', emailVerifiedAt: null });
  });
});

import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

// ADR-014 (hallazgo 5): con una réplica de lectura desfasada (aquí, una base vacía), la
// autenticación sigue funcionando porque lee las cuentas del primario.
let h: Harness;
beforeAll(async () => {
  h = await startHarness({}, { replica: true });
});
afterAll(async () => {
  await h.stop();
});

const creds = { email: 'ana@unsch.edu.pe', password: 'una-clave-larga-1' };

describe('lecturas de autenticación con una réplica desfasada', () => {
  it('el cliente de lectura es realmente otra base de datos que no tiene las cuentas', async () => {
    expect(h.db.read).not.toBe(h.db.write);
    await request(h.app)
      .post('/register')
      .send({ name: 'Ana', ...creds })
      .expect(201);
    expect(await h.db.write.user.count()).toBe(1);
    expect(await h.db.read.user.count()).toBe(0);
  });

  it('login, cambio de contraseña y nuevo login funcionan: nunca se lee una contraseña vieja de la réplica', async () => {
    await request(h.app).post('/login').send(creds).expect(200);
    await request(h.app).post('/password/forgot').send({ email: creds.email }).expect(202);
    const entries = await h.redis.xrange('notifications:email', '-', '+');
    const last = entries[entries.length - 1]![1];
    const token = new URL(last[last.indexOf('link') + 1]!).searchParams.get('token')!;
    await request(h.app)
      .post('/password/reset')
      .send({ token, password: 'nueva-clave-segura-2' })
      .expect(204);
    await request(h.app).post('/login').send(creds).expect(401);
    const ok = await request(h.app)
      .post('/login')
      .send({ email: creds.email, password: 'nueva-clave-segura-2' })
      .expect(200);
    await request(h.app)
      .get('/me')
      .set('Authorization', `Bearer ${ok.body.accessToken}`)
      .expect(200);
  });
});

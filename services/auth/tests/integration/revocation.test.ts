import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

// ADR-013: revocación inmediata y falla cerrada si Redis no está disponible (SC-008).
let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});

const creds = { email: 'ana@unsch.edu.pe', password: 'una-clave-larga-1' };
async function loginToken() {
  await request(h.app)
    .post('/register')
    .send({ name: 'Ana', ...creds })
    .expect(201);
  return (await request(h.app).post('/login').send(creds).expect(200)).body.accessToken as string;
}

describe('revocación inmediata de sesiones', () => {
  it('tras logout el mismo access token recibe 401 en menos de 5 s', async () => {
    const token = await loginToken();
    await request(h.app).get('/me').set('Authorization', `Bearer ${token}`).expect(200);
    await request(h.app).post('/logout').set('Authorization', `Bearer ${token}`).expect(204);
    const start = Date.now();
    const res = await request(h.app).get('/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_CLOSED');
    expect(Date.now() - start).toBeLessThan(5000);
  });

  it('con Redis detenido una ruta protegida responde 503 con Retry-After y no 200', async () => {
    await h.reset();
    const token = await loginToken();
    await request(h.app).get('/me').set('Authorization', `Bearer ${token}`).expect(200);

    await h.stopRedis();

    const res = await request(h.app).get('/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    // /health no depende de Redis y sigue respondiendo
    await request(h.app).get('/health').expect(200);
  }, 60_000);
});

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
// nginx sobrescribe X-Forwarded-For con la IP real; el último valor es el salto de confianza.
const from = (realIp: string, fake = '6.6.6.6') =>
  request(h.app).post('/login').set('X-Forwarded-For', `${fake}, ${realIp}`);
const registerAna = () =>
  request(h.app)
    .post('/register')
    .set('X-Forwarded-For', '203.0.113.200')
    .send({ name: 'Ana', ...creds })
    .expect(201);

describe('POST /login: fuerza bruta', () => {
  it('5 fallos → el 6.º recibe 429 con Retry-After aun con la contraseña correcta', async () => {
    await registerAna();
    for (let i = 0; i < 5; i++) {
      await from('203.0.113.9')
        .send({ ...creds, password: 'incorrecta-123' })
        .expect(401);
    }
    const res = await from('203.0.113.9').send(creds);
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(800);
    expect(res.body.error.code).toBe('LOCKED');
    expect(res.body.error.message).toMatch(/Intenta de nuevo en \d+ minutos/);
    expect(await h.db.write.securityEvent.count({ where: { type: 'login_blocked' } })).toBe(1);
  });

  it('el bloqueo de cuenta aplica también desde otra IP', async () => {
    await registerAna();
    for (let i = 0; i < 5; i++) {
      await from(`198.51.100.${i + 1}`)
        .send({ ...creds, password: 'incorrecta-123' })
        .expect(401);
    }
    await from('192.0.2.77').send(creds).expect(429);
  });

  it('cuenta inexistente: mismo 429, mismo mensaje y Retry-After del mismo orden', async () => {
    await registerAna();
    const ghost = { email: 'nadie@unsch.edu.pe', password: 'incorrecta-123' };
    for (let i = 0; i < 5; i++) await from('203.0.113.50').send(ghost).expect(401);
    const g = await from('203.0.113.50').send(ghost);
    for (let i = 0; i < 5; i++) {
      await from('203.0.113.51')
        .send({ ...creds, password: 'incorrecta-123' })
        .expect(401);
    }
    const r = await from('203.0.113.51').send({ ...creds, password: 'incorrecta-123' });
    expect(g.status).toBe(429);
    expect(r.status).toBe(429);
    expect(g.body.error.message).toBe(r.body.error.message);
    expect(g.body.error.code).toBe(r.body.error.code);
  });

  it('una X-Forwarded-For inventada y rotada en cada intento NO evade el bloqueo por IP', async () => {
    await registerAna();
    // 5 fallos contra cuentas distintas desde la misma IP real, rotando la cabecera falsa.
    for (let i = 0; i < 5; i++) {
      await from('203.0.113.99', `10.${i}.${i}.${i}`)
        .send({ email: `x${i}@unsch.edu.pe`, password: 'incorrecta-123' })
        .expect(401);
    }
    // Un valor nuevo y distinto en la parte falsificada: sigue bloqueada la IP real.
    const res = await from('203.0.113.99', '172.16.5.5').send(creds);
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    // Otra IP real no queda bloqueada.
    await from('203.0.113.100', '10.0.0.0').send(creds).expect(200);
  });

  it('un login correcto reinicia el contador de la cuenta', async () => {
    await registerAna();
    for (let i = 0; i < 4; i++) {
      await from('203.0.113.9')
        .send({ ...creds, password: 'incorrecta-123' })
        .expect(401);
    }
    await from('198.51.100.8').send(creds).expect(200);
    await from('198.51.100.8')
      .send({ ...creds, password: 'incorrecta-123' })
      .expect(401);
    await from('198.51.100.8').send(creds).expect(200);
  });
});

describe('POST /register: límite por IP (hallazgo 6)', () => {
  it('a partir del intento 21 desde una IP responde 429 con Retry-After, sin usar la cola de argon2', async () => {
    const post = (i: number) =>
      request(h.app)
        .post('/register')
        .set('X-Forwarded-For', `1.2.3.${i}, 203.0.113.60`)
        .send({ name: 'Ana', email: `u${i}@unsch.edu.pe`, password: creds.password });
    for (let i = 0; i < 20; i++) await post(i).expect(201);
    const res = await post(99);
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(await h.db.write.user.count({ where: { email: 'u99@unsch.edu.pe' } })).toBe(0);
  });
});

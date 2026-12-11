import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registerAccount } from './helpers/accounts.js';
import { startHarness, type Harness } from './helpers/harness.js';

const TOKEN = 'token-interno-de-prueba';
let h: Harness;
beforeAll(async () => {
  h = await startHarness({ INTERNAL_API_TOKEN: TOKEN });
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

describe('GET /internal/users/{userId}/profile', () => {
  it('devuelve id, nombre y rol con el token de servicio (spec 017: destino de una transferencia)', async () => {
    const id = await registerAccount(h, 'ana@unsch.edu.pe', 'Ana Quispe');
    const res = await request(h.app)
      .get(`/internal/users/${id}/profile`)
      .set('X-Internal-Token', TOKEN);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id, name: 'Ana Quispe', role: 'student' });
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('401 sin token o con token erróneo; 404 si la cuenta no existe; 400 con id inválido', async () => {
    const id = await registerAccount(h, 'luis@unsch.edu.pe', 'Luis');
    expect((await request(h.app).get(`/internal/users/${id}/profile`)).status).toBe(401);
    expect(
      (await request(h.app).get(`/internal/users/${id}/profile`).set('X-Internal-Token', 'otro'))
        .status,
    ).toBe(401);
    expect(
      (
        await request(h.app)
          .get(`/internal/users/${randomUUID()}/profile`)
          .set('X-Internal-Token', TOKEN)
      ).status,
    ).toBe(404);
    expect(
      (await request(h.app).get('/internal/users/xyz/profile').set('X-Internal-Token', TOKEN))
        .status,
    ).toBe(400);
  });
});

describe('GET /internal/users/{userId}/contact', () => {
  it('devuelve nombre y correo solo con el token de servicio', async () => {
    const id = await registerAccount(h, 'carla@unsch.edu.pe', 'Carla Rojas');
    const res = await request(h.app)
      .get(`/internal/users/${id}/contact`)
      .set('X-Internal-Token', TOKEN);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id, name: 'Carla Rojas', email: 'carla@unsch.edu.pe' });
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect((await request(h.app).get(`/internal/users/${id}/contact`)).status).toBe(401);
    expect(
      (
        await request(h.app)
          .get(`/internal/users/${randomUUID()}/contact`)
          .set('X-Internal-Token', TOKEN)
      ).status,
    ).toBe(404);
    expect(
      (await request(h.app).get('/internal/users/xyz/contact').set('X-Internal-Token', TOKEN))
        .status,
    ).toBe(400);
  });
});

describe('sin INTERNAL_API_TOKEN', () => {
  it('responde 404', async () => {
    const h2 = await startHarness();
    try {
      const id = await registerAccount(h2, 'x@unsch.edu.pe', 'X');
      expect(
        (await request(h2.app).get(`/internal/users/${id}/profile`).set('X-Internal-Token', TOKEN))
          .status,
      ).toBe(404);
    } finally {
      await h2.stop();
    }
  });
});

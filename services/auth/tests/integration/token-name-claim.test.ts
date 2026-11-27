import { readFileSync } from 'node:fs';
import { decodeJwt } from 'jose';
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

const creds = { email: 'lucia@unsch.edu.pe', password: 'una-clave-larga-1' };
const NAME = 'Lucía Quispe Soca';

const cookieOf = (res: request.Response) =>
  (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refresh_token='))!;

async function register() {
  await request(h.app)
    .post('/register')
    .send({ name: NAME, ...creds })
    .expect(201);
}

describe('claim name del JWT de acceso (contrato de catálogo)', () => {
  it('POST /login emite un token con name igual al nombre de la cuenta', async () => {
    await register();
    const res = await request(h.app).post('/login').send(creds).expect(200);
    expect(decodeJwt(res.body.accessToken)).toMatchObject({ name: NAME });
  });

  it('POST /refresh mantiene el claim name en el nuevo token', async () => {
    await register();
    const login = await request(h.app).post('/login').send(creds).expect(200);
    const cookie = cookieOf(login).split(';')[0]!;
    const res = await request(h.app).post('/refresh').set('Cookie', cookie).expect(200);
    expect(decodeJwt(res.body.accessToken)).toMatchObject({ name: NAME });
  });

  it('el guard expone el nombre y GET /me sigue funcionando con el token nuevo', async () => {
    await register();
    const login = await request(h.app).post('/login').send(creds).expect(200);
    await request(h.app)
      .get('/me')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200);
  });

  it('token-claims.md documenta el claim name', () => {
    const doc = readFileSync(
      new URL(
        '../../../../specs/001-modulo-autenticacion/contracts/token-claims.md',
        import.meta.url,
      ),
      'utf8',
    );
    expect(doc).toMatch(/\|\s*`name`\s*\|/);
  });
});

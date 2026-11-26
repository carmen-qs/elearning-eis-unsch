import request from 'supertest';
import type { Harness } from './harness.js';

export const PASSWORD = 'una-clave-larga-1';

/** Registra una cuenta y devuelve su id. */
export async function registerAccount(h: Harness, email: string, name = 'Ana') {
  const res = await request(h.app)
    .post('/register')
    .send({ name, email, password: PASSWORD })
    .expect(201);
  return res.body.id as string;
}

/** Inicia sesión y devuelve el token de acceso. `ip` simula el último salto de confianza. */
export async function loginAs(h: Harness, email: string, ip = '203.0.113.9') {
  const res = await request(h.app)
    .post('/login')
    .set('X-Forwarded-For', `1.1.1.1, ${ip}`)
    .send({ email, password: PASSWORD })
    .expect(200);
  return res.body.accessToken as string;
}

/** Crea una cuenta Dirección (rol asignado directamente en la base) y devuelve id y token. */
export async function directorSession(h: Harness, email = 'dir@unsch.edu.pe') {
  const id = await registerAccount(h, email, 'Dirección');
  await h.db.write.user.update({ where: { id }, data: { role: 'director' } });
  return { id, token: await loginAs(h, email) };
}

/** Último enlace de correo publicado en el stream, devuelto como token (solo para pruebas). */
export async function lastMailToken(h: Harness): Promise<string> {
  const entries = await h.redis.xrange('notifications:email', '-', '+');
  const fields = entries[entries.length - 1]![1];
  const link = fields[fields.indexOf('link') + 1]!;
  return new URL(link).searchParams.get('token')!;
}

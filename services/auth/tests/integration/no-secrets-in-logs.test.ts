import { Writable } from 'node:stream';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/http/app.js';
import {
  directorSession,
  lastMailToken,
  loginAs,
  PASSWORD,
  registerAccount,
} from './helpers/accounts.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
let logs: string[] = [];
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
  logs = [];
});

/** App con un logger a nivel debug cuya salida se captura (todos los niveles). */
function capturedApp() {
  const sink = new Writable({
    write(chunk, _enc, cb) {
      logs.push(String(chunk));
      cb();
    },
  });
  const logger = pino({ name: 'auth', level: 'trace' }, sink);
  const container = { ...h.container, logger };
  container.deps = { ...h.container.deps, logger };
  return createApp(container as typeof h.container);
}

const NEW_PASSWORD = 'otra-clave-larga-2';
const WRONG = 'incorrecta-claveXYZ';

describe('ningún log ni evento contiene contraseñas, tokens ni enlaces completos', () => {
  it('recorre registro, verificación, login, fallos, bloqueo, recuperación, roles y refresh', async () => {
    const app = capturedApp();
    const secrets = new Set<string>([PASSWORD, NEW_PASSWORD, WRONG]);
    const email = 'ana@unsch.edu.pe';

    await request(app)
      .post('/register')
      .send({ name: 'Ana', email, password: PASSWORD })
      .expect(201);
    const verifyToken = await lastMailToken(h);
    secrets.add(verifyToken);
    await request(app).post('/verify-email').send({ token: verifyToken }).expect(204);

    const login = await request(app).post('/login').send({ email, password: PASSWORD }).expect(200);
    secrets.add(login.body.accessToken);
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    const refreshValue = decodeURIComponent(cookie.split('=')[1]!);
    secrets.add(refreshValue);
    secrets.add(refreshValue.split('.')[2]!); // la parte secreta del refresh

    const refreshed = await request(app).post('/refresh').set('Cookie', cookie).expect(200);
    secrets.add(refreshed.body.accessToken);
    // reutilización del refresh viejo fuera de la ventana: también se audita
    await request(app).post('/refresh').set('Cookie', cookie);

    for (let i = 0; i < 6; i++) {
      await request(app).post('/login').send({ email, password: WRONG });
    }
    await request(app).post('/verify-email').send({ token: 'token-inventado-123' });

    await request(app).post('/password/forgot').send({ email }).expect(202);
    const resetToken = await lastMailToken(h);
    secrets.add(resetToken);
    await request(app).post('/password/reset').send({ token: resetToken, password: NEW_PASSWORD });
    await request(app).post('/password/reset').send({ token: resetToken, password: NEW_PASSWORD });

    const dir = await directorSession(h);
    secrets.add(dir.token);
    const target = await registerAccount(h, 'luis@unsch.edu.pe', 'Luis');
    await request(app)
      .put(`/users/${target}/role`)
      .set('Authorization', `Bearer ${dir.token}`)
      .send({ role: 'teacher' })
      .expect(200);
    await loginAs(h, 'luis@unsch.edu.pe');

    // --- Logs ---
    const logText = logs.join('\n');
    expect(logText.length).toBeGreaterThan(0);
    for (const secret of secrets) {
      expect(logText.includes(secret), `un log contiene un secreto (${secret.slice(0, 6)}…)`).toBe(
        false,
      );
    }
    expect(logText).not.toMatch(/verify-email\?token=|reset-password\?token=|[?&]token=/);
    expect(logText).not.toMatch(/passwordHash|\$argon2/);
    expect(logText).not.toMatch(/"authorization"|"cookie"|set-cookie/i);

    // --- Eventos de seguridad (base de datos) ---
    const events = await h.db.write.securityEvent.findMany();
    expect(events.length).toBeGreaterThan(8);
    const eventText = JSON.stringify(events);
    for (const secret of secrets) {
      expect(
        eventText.includes(secret),
        `un evento contiene un secreto (${secret.slice(0, 6)}…)`,
      ).toBe(false);
    }
    expect(eventText).not.toMatch(/[?&]token=|https?:\/\/|\$argon2|passwordHash/);
    const types = new Set(events.map((e) => e.type));
    for (const t of [
      'register',
      'email_verified',
      'login_ok',
      'login_failed',
      'login_blocked',
      'password_reset_requested',
      'password_reset_done',
      'role_changed',
    ]) {
      expect(types, t).toContain(t);
    }
  });

  it('los hashes de contraseña no salen en ninguna respuesta de la API', async () => {
    const dir = await directorSession(h);
    await registerAccount(h, 'ana@unsch.edu.pe');
    const bodies = [
      (await request(h.app).get('/me').set('Authorization', `Bearer ${dir.token}`)).text,
      (
        await request(h.app)
          .get('/security-events?limit=100')
          .set('Authorization', `Bearer ${dir.token}`)
      ).text,
    ];
    for (const b of bodies) expect(b).not.toMatch(/\$argon2|passwordHash|password_hash/);
  });
});

import { Writable } from 'node:stream';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createErrorMiddleware, createLogger, createRequestId } from '@eis/shared';
import { webhookBasicAuth } from '../../../src/http/middleware/webhook-basic-auth.js';

/**
 * Basic Auth opcional del webhook de Culqi (spec 013, contracts/webhook-basic-auth.md, casos 1 a 7 y 9).
 * El manejador cuenta cuántas veces se leyó el cuerpo: en un rechazo debe ser 0 (el 401 ocurre antes).
 */
const USER = 'culqi-aviso';
const PASSWORD = 'contrasena-larga-de-prueba-123';
const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;

let lecturas = 0;
let logs: string[] = [];

function buildApp(creds: { user: string; password: string } | null) {
  logs = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      logs.push(chunk.toString());
      cb();
    },
  });
  const logger = createLogger('purchase-test', 'info', sink);
  const app = express();
  app.use(createRequestId({ logger }));
  app.post(
    '/webhooks/payment',
    webhookBasicAuth(creds, logger),
    express.raw({ type: '*/*' }),
    (req, res) => {
      lecturas += 1;
      res.json({ received: true, bytes: Buffer.isBuffer(req.body) ? req.body.length : 0 });
    },
  );
  app.use(createErrorMiddleware(logger));
  return app;
}

const aviso = JSON.stringify({ object: 'event', id: 'evt_1', type: 'charge.creation.succeeded' });

beforeEach(() => {
  lecturas = 0;
});

describe('webhookBasicAuth', () => {
  it('1. sin credenciales configuradas, deja pasar el aviso como hoy', async () => {
    const res = await request(buildApp(null))
      .post('/webhooks/payment')
      .set('Content-Type', 'application/json')
      .send(aviso);
    expect(res.status).toBe(200);
    expect(lecturas).toBe(1);
  });

  it('2. con credenciales correctas, procesa el aviso', async () => {
    const res = await request(buildApp({ user: USER, password: PASSWORD }))
      .post('/webhooks/payment')
      .set('Authorization', basic(USER, PASSWORD))
      .set('Content-Type', 'application/json')
      .send(aviso);
    expect(res.status).toBe(200);
    expect(lecturas).toBe(1);
  });

  const rechazos: Array<[string, string | undefined]> = [
    ['3. sin cabecera Authorization', undefined],
    ['4. contraseña incorrecta', basic(USER, 'otra-contrasena')],
    ['5. usuario incorrecto', basic('otro-usuario', PASSWORD)],
    ['6. otro esquema (Bearer)', `Bearer ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`],
    ['7a. base64 inválido', 'Basic %%%no-es-base64%%%'],
    ['7b. sin separador «:»', `Basic ${Buffer.from(`${USER}${PASSWORD}`).toString('base64')}`],
    ['7c. Basic vacío', 'Basic '],
  ];

  it.each(rechazos)('%s ⇒ 401 sin leer el cuerpo', async (_caso, header) => {
    const req = request(buildApp({ user: USER, password: PASSWORD }))
      .post('/webhooks/payment')
      .set('Content-Type', 'application/json');
    if (header !== undefined) req.set('Authorization', header);
    const res = await req.send(aviso);
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe('Basic realm="culqi-webhook"');
    expect(res.body).toEqual({ error: { code: 'UNAUTHORIZED', message: 'Aviso no autorizado' } });
    expect(lecturas).toBe(0);
  });

  it('acepta el esquema sin distinguir mayúsculas («basic»)', async () => {
    const res = await request(buildApp({ user: USER, password: PASSWORD }))
      .post('/webhooks/payment')
      .set('Authorization', basic(USER, PASSWORD).replace('Basic', 'basic'))
      .send(aviso);
    expect(res.status).toBe(200);
  });

  it('una contraseña que solo comparte el prefijo no pasa', async () => {
    const res = await request(buildApp({ user: USER, password: PASSWORD }))
      .post('/webhooks/payment')
      .set('Authorization', basic(USER, `${PASSWORD}extra`))
      .send(aviso);
    expect(res.status).toBe(401);
  });

  it('9. los registros no contienen la cabecera, el usuario ni la contraseña', async () => {
    const app = buildApp({ user: USER, password: PASSWORD });
    const malo = basic(USER, 'contrasena-equivocada');
    await request(app).post('/webhooks/payment').set('Authorization', malo).send(aviso);
    await request(app)
      .post('/webhooks/payment')
      .set('Authorization', basic(USER, PASSWORD))
      .send(aviso);
    const salida = logs.join('');
    expect(salida).toContain('webhook.auth_rejected');
    for (const sensible of [
      malo,
      basic(USER, PASSWORD),
      Buffer.from(`${USER}:${PASSWORD}`).toString('base64'),
      PASSWORD,
      'contrasena-equivocada',
      USER,
    ]) {
      expect(salida).not.toContain(sensible);
    }
  });
});

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import request from 'supertest';
import { parse } from 'yaml';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  directorSession,
  lastMailToken,
  loginAs,
  PASSWORD,
  registerAccount,
} from './helpers/accounts.js';
import { startHarness, type Harness } from './helpers/harness.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const doc: any = parse(readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8'));
const METHODS = ['get', 'post', 'put', 'delete', 'patch'] as const;
const operations: Array<{ method: string; path: string; op: any }> = Object.entries<any>(
  doc.paths,
).flatMap(([path, item]) =>
  METHODS.filter((m) => item[m]).map((method) => ({ method, path, op: item[method] })),
);

// ajv-formats es CommonJS: bajo NodeNext la función llega en `.default`.
const addFormats = (addFormatsModule as unknown as { default: (a: unknown) => void }).default;
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: 'https://eis.test/openapi.json', ...doc });

const resolve = (o: any): any => {
  if (o && typeof o === 'object' && typeof o.$ref === 'string') {
    return o.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce((acc: any, k: string) => acc[k], doc);
  }
  return o;
};
const absolutize = (schema: any): any =>
  JSON.parse(
    JSON.stringify(schema).replace(/"\$ref":"#\//g, '"$ref":"https://eis.test/openapi.json#/'),
  );

/** El código HTTP está documentado y el cuerpo y las cabeceras cumplen lo declarado. */
function conforms(res: request.Response, method: string, path: string) {
  const op = doc.paths[path]?.[method]?.responses;
  expect(op, `${method} ${path} no existe en openapi.yaml`).toBeDefined();
  const declared = op[String(res.status)];
  expect(
    declared,
    `${method.toUpperCase()} ${path} respondió ${res.status}, que openapi.yaml no declara`,
  ).toBeDefined();
  const response = resolve(declared);
  const schema = response.content?.['application/json']?.schema;
  if (schema) {
    const validate = ajv.compile(absolutize(schema));
    expect(
      validate(res.body),
      `${method} ${path} ${res.status}: ${JSON.stringify(validate.errors)}`,
    ).toBe(true);
  } else {
    expect(res.text ?? '', `${method} ${path} ${res.status} debía venir sin cuerpo`).toBe('');
  }
  for (const [name, h] of Object.entries<any>(response.headers ?? {})) {
    if (h.required) expect(res.headers[name.toLowerCase()], `cabecera ${name}`).toBeDefined();
  }
}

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

const call = (method: 'get' | 'post' | 'put', path: string, token?: string) => {
  const r = request(h.app)[method](path);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};
const creds = { email: 'ana@unsch.edu.pe', password: PASSWORD };
const cookiesOf = (res: request.Response) =>
  (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]!);
const UNKNOWN_ID = '3f6b2c1e-0d4a-4a53-9f43-0a1f6a2f8f11';

describe('openapi.yaml', () => {
  it('es un documento OpenAPI 3.1 con las 17 rutas, cada una con operationId único y respuestas', () => {
    expect(doc.openapi).toMatch(/^3\.1/);
    expect(operations).toHaveLength(17);
    const ids = operations.map((o) => o.op.operationId);
    expect(new Set(ids).size).toBe(17);
    for (const { op, method, path } of operations) {
      expect(Object.keys(op.responses ?? {}).length, `${method} ${path}`).toBeGreaterThan(0);
    }
  });

  it('todos los $ref apuntan a algo que existe', () => {
    const refs = [...JSON.stringify(doc).matchAll(/"\$ref":"([^"]+)"/g)].map((m) => m[1]!);
    expect(refs.length).toBeGreaterThan(20);
    for (const ref of refs) expect(resolve({ $ref: ref }), ref).toBeDefined();
  });

  it('los esquemas de respuesta compilan', () => {
    for (const name of Object.keys(doc.components.schemas)) {
      expect(
        () => ajv.compile({ $ref: `https://eis.test/openapi.json#/components/schemas/${name}` }),
        name,
      ).not.toThrow();
    }
  });
});

describe('las respuestas reales cumplen openapi.yaml (17 rutas)', () => {
  it('sistema: GET /health y GET /.well-known/jwks.json', async () => {
    conforms(await call('get', '/health').expect(200), 'get', '/health');
    conforms(
      await call('get', '/.well-known/jwks.json').expect(200),
      'get',
      '/.well-known/jwks.json',
    );
  });

  it('cuenta: registro, verificación y reenvío', async () => {
    const reg = await call('post', '/register')
      .send({ name: 'Ana', ...creds })
      .expect(201);
    conforms(reg, 'post', '/register');
    conforms(
      await call('post', '/register')
        .send({ name: 'Ana', ...creds })
        .expect(409),
      'post',
      '/register',
    );
    conforms(await call('post', '/register').send({}).expect(400), 'post', '/register');
    const big = await call('post', '/register').send({ name: 'x'.repeat(20_000) });
    expect(big.status).toBe(413);
    conforms(big, 'post', '/register');

    const resend = await call('post', '/verify-email/resend').send({ email: creds.email });
    conforms(resend, 'post', '/verify-email/resend');
    conforms(
      await call('post', '/verify-email/resend').send({ email: 'no' }).expect(400),
      'post',
      '/verify-email/resend',
    );

    const token = await lastMailToken(h);
    conforms(
      await call('post', '/verify-email').send({ token }).expect(204),
      'post',
      '/verify-email',
    );
    conforms(
      await call('post', '/verify-email').send({ token }).expect(410),
      'post',
      '/verify-email',
    );
    conforms(await call('post', '/verify-email').send({}).expect(400), 'post', '/verify-email');
  });

  it('sesión: login, me, refresh y logout', async () => {
    await registerAccount(h, creds.email);
    const bad = await call('post', '/login')
      .send({ ...creds, password: 'incorrecta-123' })
      .expect(401);
    conforms(bad, 'post', '/login');
    conforms(await call('post', '/login').send({}).expect(400), 'post', '/login');
    const login = await call('post', '/login').send(creds).expect(200);
    conforms(login, 'post', '/login');
    const token = login.body.accessToken as string;

    conforms(await call('get', '/me', token).expect(200), 'get', '/me');
    conforms(await call('get', '/me').expect(401), 'get', '/me');

    const refreshed = await call('post', '/refresh').set('Cookie', cookiesOf(login)).expect(200);
    conforms(refreshed, 'post', '/refresh');
    conforms(await call('post', '/refresh').expect(401), 'post', '/refresh');
    conforms(
      await call('post', '/refresh')
        .set('Cookie', `refresh_token=${'x'.repeat(400)}`)
        .expect(400),
      'post',
      '/refresh',
    );

    conforms(await call('post', '/logout', token).expect(204), 'post', '/logout');
    conforms(await call('post', '/logout').expect(401), 'post', '/logout');
  });

  it('sesión: bloqueo por fuerza bruta (429 con Retry-After)', async () => {
    await registerAccount(h, creds.email);
    for (let i = 0; i < 5; i++) {
      await call('post', '/login')
        .send({ ...creds, password: 'incorrecta-123' })
        .expect(401);
    }
    const locked = await call('post', '/login').send(creds).expect(429);
    conforms(locked, 'post', '/login');
    expect(locked.headers['retry-after']).toBeDefined();
  });

  it('contraseña: forgot y reset', async () => {
    await registerAccount(h, creds.email);
    conforms(
      await call('post', '/password/forgot').send({ email: creds.email }).expect(202),
      'post',
      '/password/forgot',
    );
    conforms(
      await call('post', '/password/forgot').send({ email: 'no' }).expect(400),
      'post',
      '/password/forgot',
    );
    const token = await lastMailToken(h);
    const newPassword = 'otra-clave-larga-2';
    conforms(
      await call('post', '/password/reset').send({ token, password: newPassword }).expect(204),
      'post',
      '/password/reset',
    );
    conforms(
      await call('post', '/password/reset').send({ token, password: newPassword }).expect(410),
      'post',
      '/password/reset',
    );
    conforms(
      await call('post', '/password/reset').send({ token: 'x', password: 'corta' }).expect(400),
      'post',
      '/password/reset',
    );
  });

  it('administración: rol, sesiones y eventos de seguridad', async () => {
    const dir = await directorSession(h);
    const ana = await registerAccount(h, creds.email);
    const student = await loginAs(h, creds.email);

    const role = `/users/{userId}/role`;
    const put = (id: string, token: string | undefined, body: object) =>
      call('put', `/users/${id}/role`, token).send(body);
    conforms(await put(ana, dir.token, { role: 'teacher' }).expect(200), 'put', role);
    conforms(await put(ana, dir.token, { role: 'nada' }).expect(400), 'put', role);
    conforms(await put(ana, undefined, { role: 'teacher' }).expect(401), 'put', role);
    conforms(await put(ana, student, { role: 'teacher' }).expect(403), 'put', role);
    conforms(await put(UNKNOWN_ID, dir.token, { role: 'teacher' }).expect(404), 'put', role);

    const sessions = `/users/{userId}/sessions`;
    const list = (id: string, token?: string) => call('get', `/users/${id}/sessions`, token);
    conforms(await list(ana, dir.token).expect(200), 'get', sessions);
    conforms(await list('no-uuid', dir.token).expect(400), 'get', sessions);
    conforms(await list(ana).expect(401), 'get', sessions);
    conforms(await list(ana, student).expect(403), 'get', sessions);
    conforms(await list(UNKNOWN_ID, dir.token).expect(404), 'get', sessions);

    conforms(
      await call('get', '/security-events', dir.token).expect(200),
      'get',
      '/security-events',
    );
    conforms(
      await call('get', '/security-events?limit=0', dir.token).expect(400),
      'get',
      '/security-events',
    );
    conforms(await call('get', '/security-events').expect(401), 'get', '/security-events');
    conforms(await call('get', '/security-events', student).expect(403), 'get', '/security-events');
  });

  it('503 con Retry-After cuando Redis no responde (falla cerrada)', async () => {
    // Se comprueba en revocation.test.ts; aquí solo que openapi.yaml lo declara donde corresponde.
    for (const [method, path] of [
      ['get', '/me'],
      ['post', '/logout'],
      ['put', '/users/{userId}/role'],
      ['get', '/users/{userId}/sessions'],
      ['get', '/security-events'],
    ] as const) {
      expect(doc.paths[path][method].responses['503'], `${method} ${path}`).toBeDefined();
    }
  });
});

describe('toda ruta con entradas rechaza con 400 las inválidas', () => {
  // Rutas sin params, query ni body (no hay nada que validar): lo comprueba la prueba siguiente.
  const withoutInput = ['/health', '/.well-known/jwks.json', '/logout', '/me', '/admin/metrics'];

  it('la lista de rutas sin entradas coincide con openapi.yaml', () => {
    const noInput = operations
      .filter(({ op }) => !op.parameters?.length && !op.requestBody)
      .map(({ path }) => path)
      .filter((p) => p !== '/refresh'); // /refresh valida la cookie
    expect(noInput.sort()).toEqual([...withoutInput].sort());
  });

  type Case = { method: 'get' | 'post' | 'put'; path: string; send?: object; cookie?: string };
  const cases: Case[] = [
    { method: 'post', path: '/register', send: { name: '', email: 'x', password: '1' } },
    { method: 'post', path: '/register', send: { name: 5 } },
    { method: 'post', path: '/verify-email', send: { token: 5 } },
    { method: 'post', path: '/verify-email/resend', send: { email: 'no-es-correo' } },
    { method: 'post', path: '/login', send: { email: 'a@b.pe' } },
    { method: 'post', path: '/login', send: { email: 'a@b.pe', password: 'x', deviceName: 5 } },
    { method: 'post', path: '/refresh', cookie: `refresh_token=${'x'.repeat(400)}` },
    { method: 'post', path: '/password/forgot', send: { email: 'no' } },
    { method: 'post', path: '/password/reset', send: { token: '', password: 'corta' } },
    { method: 'put', path: `/users/no-uuid/role`, send: { role: 'teacher' } },
    { method: 'put', path: `/users/${UNKNOWN_ID}/role`, send: { role: 'admin' } },
    { method: 'put', path: `/users/${UNKNOWN_ID}/role`, send: {} },
    { method: 'get', path: '/internal/users/no-uuid/profile' },
    { method: 'get', path: '/internal/users/no-uuid/contact' },
    { method: 'get', path: '/users/no-uuid/sessions' },
    { method: 'get', path: `/users/${UNKNOWN_ID}/sessions?limit=abc` },
    { method: 'get', path: `/users/${UNKNOWN_ID}/sessions?limit=101` },
    { method: 'get', path: `/users/${UNKNOWN_ID}/sessions?cursor=%25%25` },
    { method: 'get', path: '/security-events?userId=abc' },
    { method: 'get', path: '/security-events?type=inventado' },
    { method: 'get', path: '/security-events?from=ayer' },
    { method: 'get', path: '/security-events?limit=0' },
    { method: 'get', path: '/security-events?cursor=%25%25' },
    { method: 'get', path: '/security-events?from=2026-02-01T00:00:00Z&to=2026-01-01T00:00:00Z' },
  ];

  it('cubre cada ruta con entradas de openapi.yaml', () => {
    const covered = new Set(
      cases.map((c) => c.path.replace(/\?.*$/, '').replace(/\/users\/[^/]+\//, '/users/{userId}/')),
    );
    const needed = operations
      .filter(({ op }) => op.parameters?.length || op.requestBody || op.operationId === 'refresh')
      .map(({ path }) => path);
    for (const p of needed) expect(covered, p).toContain(p);
  });

  it.each(cases)('$method $path → 400 en español con el cuerpo de error documentado', async (c) => {
    const dir = await directorSession(h);
    const needsAuth = c.path.startsWith('/users') || c.path.startsWith('/security-events');
    const r = call(c.method, c.path, needsAuth ? dir.token : undefined);
    if (c.cookie) r.set('Cookie', c.cookie);
    const res = await (c.send ? r.send(c.send) : r);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/Invalid input|expected|received/i);
    const spec = c.path.replace(/\?.*$/, '').replace(/\/users\/[^/]+\//, '/users/{userId}/');
    conforms(res, c.method, spec);
  });
});

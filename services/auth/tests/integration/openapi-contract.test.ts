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
  // Spec 017: el catálogo se simula (cursos activos de un docente).
  h.container.deps.catalogCourses = { activeCourses: async () => [] };
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, token?: string) => {
  const r = request(h.app)[method](path);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};
const creds = { email: 'ana@unsch.edu.pe', password: PASSWORD };
const cookiesOf = (res: request.Response) =>
  (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]!);
const UNKNOWN_ID = '3f6b2c1e-0d4a-4a53-9f43-0a1f6a2f8f11';

describe('openapi.yaml', () => {
  it('es un documento OpenAPI 3.1 con las 31 rutas, cada una con operationId único y respuestas', () => {
    expect(doc.openapi).toMatch(/^3\.1/);
    expect(operations).toHaveLength(31);
    const ids = operations.map((o) => o.op.operationId);
    expect(new Set(ids).size).toBe(31);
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

describe('las respuestas reales cumplen openapi.yaml (31 rutas)', () => {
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

  it('postulaciones para enseñar (spec 017, US1)', async () => {
    const dir = await directorSession(h);
    await registerAccount(h, creds.email);
    const student = await loginAs(h, creds.email);
    const fields = {
      specialty: 'Bases de datos',
      bio: 'Ingeniero de sistemas con 8 años enseñando bases de datos en la UNSCH y en institutos.',
      profileUrl: 'https://www.linkedin.com/in/luis-huaman',
      proposedTitle: 'SQL desde cero',
      proposedSummary: 'Consultas, índices y diseño de tablas con ejemplos reales.',
    };
    const ev = '/director/onboarding-events';
    conforms(await call('get', ev, dir.token).expect(200), 'get', ev);
    conforms(await call('get', `${ev}?type=login_failed`, dir.token).expect(400), 'get', ev);
    conforms(await call('get', ev).expect(401), 'get', ev);
    conforms(await call('get', ev, student).expect(403), 'get', ev);
    const me = '/teacher-applications/me';
    const post = '/teacher-applications';
    const list = '/director/teacher-applications';
    conforms(await call('get', me, student).expect(200), 'get', me);
    conforms(await call('get', me).expect(401), 'get', me);
    conforms(await call('post', post).send(fields).expect(401), 'post', post);
    conforms(await call('post', post, student).send({}).expect(400), 'post', post);
    const a = await call('post', post, student).send(fields).expect(201);
    conforms(a, 'post', post);
    conforms(await call('post', post, student).send(fields).expect(409), 'post', post);
    conforms(await call('post', post, dir.token).send(fields).expect(403), 'post', post);
    conforms(await call('get', me, student).expect(200), 'get', me);
    conforms(await call('get', list, dir.token).expect(200), 'get', list);
    conforms(await call('get', `${list}?limit=0`, dir.token).expect(400), 'get', list);
    conforms(await call('get', list).expect(401), 'get', list);
    conforms(await call('get', list, student).expect(403), 'get', list);
    for (const action of ['approve', 'reject'] as const) {
      const spec = `${list}/{applicationId}/${action}`;
      const send = action === 'reject' ? { reason: 'Motivo suficientemente largo' } : {};
      conforms(
        await call('post', `${list}/no-uuid/${action}`, dir.token).send(send).expect(400),
        'post',
        spec,
      );
      conforms(
        await call('post', `${list}/${UNKNOWN_ID}/${action}`, dir.token).send(send).expect(404),
        'post',
        spec,
      );
      conforms(
        await call('post', `${list}/${a.body.id}/${action}`).send(send).expect(401),
        'post',
        spec,
      );
      conforms(
        await call('post', `${list}/${a.body.id}/${action}`, student).send(send).expect(403),
        'post',
        spec,
      );
    }
    const spec = `${list}/{applicationId}/reject`;
    conforms(
      await call('post', `${list}/${a.body.id}/reject`, dir.token)
        .send({ reason: 'Motivo suficientemente largo' })
        .expect(200),
      'post',
      spec,
    );
    conforms(
      await call('post', `${list}/${a.body.id}/approve`, dir.token).expect(409),
      'post',
      `${list}/{applicationId}/approve`,
    );
  });

  it('incorporación de docentes (spec 017): invitaciones, enlace público y quitar el rol', async () => {
    const dir = await directorSession(h);
    await registerAccount(h, creds.email);
    const student = await loginAs(h, creds.email);
    const inv = '/director/teacher-invitations';
    const body = { name: 'Luis Huamán', email: 'luis@unsch.edu.pe' };
    const created = await call('post', inv, dir.token).send(body).expect(201);
    conforms(created, 'post', inv);
    conforms(await call('post', inv, dir.token).send(body).expect(409), 'post', inv);
    conforms(await call('post', inv, dir.token).send({}).expect(400), 'post', inv);
    conforms(await call('post', inv).send(body).expect(401), 'post', inv);
    conforms(await call('post', inv, student).send(body).expect(403), 'post', inv);
    conforms(await call('get', inv, dir.token).expect(200), 'get', inv);
    conforms(await call('get', `${inv}?status=nada`, dir.token).expect(400), 'get', inv);
    conforms(await call('get', inv).expect(401), 'get', inv);
    conforms(await call('get', inv, student).expect(403), 'get', inv);

    const id = created.body.id as string;
    for (const action of ['resend', 'revoke'] as const) {
      const spec = `${inv}/{invitationId}/${action}`;
      conforms(await call('post', `${inv}/${id}/${action}`, dir.token).expect(200), 'post', spec);
      conforms(await call('post', `${inv}/no-uuid/${action}`, dir.token).expect(400), 'post', spec);
      conforms(
        await call('post', `${inv}/${UNKNOWN_ID}/${action}`, dir.token).expect(404),
        'post',
        spec,
      );
      conforms(await call('post', `${inv}/${id}/${action}`).expect(401), 'post', spec);
      conforms(await call('post', `${inv}/${id}/${action}`, student).expect(403), 'post', spec);
    }
    // ya revocada: no se reenvía ni se revoca otra vez
    conforms(
      await call('post', `${inv}/${id}/revoke`, dir.token).expect(409),
      'post',
      `${inv}/{invitationId}/revoke`,
    );
    conforms(
      await call('post', `${inv}/${id}/resend`, dir.token).expect(409),
      'post',
      `${inv}/{invitationId}/resend`,
    );

    // enlace público
    const pub = '/invitations/{token}';
    const acc = '/invitations/{token}/accept';
    await call('post', inv, dir.token)
      .send({ name: 'Rosa Pérez', email: 'rosa@unsch.edu.pe' })
      .expect(201);
    const entries = await h.redis.xrange('notifications:email', '-', '+');
    const f = entries.at(-1)![1];
    const token = f[f.indexOf('link') + 1]!.split('/invitacion/')[1]!;
    conforms(await call('get', `/invitations/${token}`).expect(200), 'get', pub);
    conforms(await call('get', '/invitations/corto').expect(400), 'get', pub);
    conforms(await call('get', `/invitations/${'x'.repeat(43)}`).expect(404), 'get', pub);
    conforms(
      await call('post', `/invitations/${token}/accept`).send({ password: 'corta' }).expect(400),
      'post',
      acc,
    );
    conforms(
      await call('post', `/invitations/${'x'.repeat(43)}/accept`)
        .send({})
        .expect(404),
      'post',
      acc,
    );
    conforms(
      await call('post', `/invitations/${token}/accept`, student).send({}).expect(409),
      'post',
      acc,
    );
    const ok = await call('post', `/invitations/${token}/accept`)
      .send({ password: PASSWORD })
      .expect(200);
    conforms(ok, 'post', acc);
    conforms(await call('get', `/invitations/${token}`).expect(410), 'get', pub);
    conforms(
      await call('post', `/invitations/${token}/accept`).send({ password: PASSWORD }).expect(410),
      'post',
      acc,
    );
    const anaToken = await call('post', inv, dir.token)
      .send({ name: 'Ana Pérez', email: creds.email })
      .expect(201);
    expect(anaToken.body.status).toBe('pending');
    const e2 = (await h.redis.xrange('notifications:email', '-', '+')).at(-1)![1];
    const t2 = e2[e2.indexOf('link') + 1]!.split('/invitacion/')[1]!;
    conforms(await call('post', `/invitations/${t2}/accept`).send({}).expect(401), 'post', acc);

    // docentes
    const teachers = '/director/teachers';
    conforms(await call('get', teachers, dir.token).expect(200), 'get', teachers);
    conforms(
      await call('get', `${teachers}?q=${'x'.repeat(200)}`, dir.token).expect(400),
      'get',
      teachers,
    );
    conforms(await call('get', teachers).expect(401), 'get', teachers);
    conforms(await call('get', teachers, student).expect(403), 'get', teachers);
    const del = '/director/teachers/{userId}';
    const teacherId = ok.body.user.id as string;
    conforms(
      await call('delete', `${teachers}/${teacherId}`, dir.token).expect(200),
      'delete',
      del,
    );
    conforms(
      await call('delete', `${teachers}/${teacherId}`, dir.token).expect(409),
      'delete',
      del,
    );
    conforms(await call('delete', `${teachers}/no-uuid`, dir.token).expect(400), 'delete', del);
    conforms(
      await call('delete', `${teachers}/${UNKNOWN_ID}`, dir.token).expect(404),
      'delete',
      del,
    );
    conforms(await call('delete', `${teachers}/${teacherId}`).expect(401), 'delete', del);
    conforms(await call('delete', `${teachers}/${teacherId}`, student).expect(403), 'delete', del);
  });

  it('503 con Retry-After cuando Redis no responde (falla cerrada)', async () => {
    // Se comprueba en revocation.test.ts; aquí solo que openapi.yaml lo declara donde corresponde.
    for (const [method, path] of [
      ['get', '/me'],
      ['post', '/logout'],
      ['put', '/users/{userId}/role'],
      ['get', '/users/{userId}/sessions'],
      ['get', '/security-events'],
      ['delete', '/director/teachers/{userId}'],
    ] as const) {
      expect(doc.paths[path][method].responses['503'], `${method} ${path}`).toBeDefined();
    }
  });
});

describe('toda ruta con entradas rechaza con 400 las inválidas', () => {
  // Rutas sin params, query ni body (no hay nada que validar): lo comprueba la prueba siguiente.
  const withoutInput = [
    '/health',
    '/.well-known/jwks.json',
    '/logout',
    '/me',
    '/admin/metrics',
    '/teacher-applications/me',
  ];

  it('la lista de rutas sin entradas coincide con openapi.yaml', () => {
    const noInput = operations
      .filter(({ op }) => !op.parameters?.length && !op.requestBody)
      .map(({ path }) => path)
      .filter((p) => p !== '/refresh'); // /refresh valida la cookie
    expect(noInput.sort()).toEqual([...withoutInput].sort());
  });

  type Case = {
    method: 'get' | 'post' | 'put' | 'delete';
    path: string;
    send?: object;
    cookie?: string;
  };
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
    // Spec 017
    { method: 'post', path: '/director/teacher-invitations', send: { name: 5 } },
    { method: 'get', path: '/director/teacher-invitations?limit=0' },
    { method: 'post', path: '/director/teacher-invitations/no-uuid/resend' },
    { method: 'post', path: '/director/teacher-invitations/no-uuid/revoke' },
    { method: 'get', path: '/director/teachers?limit=abc' },
    { method: 'delete', path: '/director/teachers/no-uuid' },
    { method: 'get', path: '/invitations/corto' },
    { method: 'post', path: '/invitations/corto/accept', send: {} },
    { method: 'post', path: '/teacher-applications', send: { specialty: 5 } },
    { method: 'get', path: '/director/onboarding-events?userId=no-uuid' },
    { method: 'get', path: '/director/teacher-applications?status=nada' },
    { method: 'post', path: '/director/teacher-applications/no-uuid/approve' },
    { method: 'post', path: '/director/teacher-applications/no-uuid/reject', send: {} },
  ];
  /** Ruta concreta → ruta de openapi.yaml. */
  const specPath = (p: string) =>
    p
      .replace(/\?.*$/, '')
      .replace(/\/users\/[^/]+\//, '/users/{userId}/')
      .replace(
        /\/director\/teacher-invitations\/[^/]+\//,
        '/director/teacher-invitations/{invitationId}/',
      )
      .replace(/^\/director\/teachers\/[^/]+$/, '/director/teachers/{userId}')
      .replace(
        /\/director\/teacher-applications\/[^/]+\//,
        '/director/teacher-applications/{applicationId}/',
      )
      .replace(/^\/invitations\/[^/]+/, '/invitations/{token}');

  it('cubre cada ruta con entradas de openapi.yaml', () => {
    const covered = new Set(cases.map((c) => specPath(c.path)));
    const needed = operations
      .filter(({ op }) => op.parameters?.length || op.requestBody || op.operationId === 'refresh')
      .map(({ path }) => path);
    for (const p of needed) expect(covered, p).toContain(p);
  });

  it.each(cases)('$method $path → 400 en español con el cuerpo de error documentado', async (c) => {
    const dir = await directorSession(h);
    const needsAuth =
      c.path.startsWith('/users') ||
      c.path.startsWith('/security-events') ||
      c.path.startsWith('/director') ||
      c.path.startsWith('/teacher-applications');
    const r = call(c.method, c.path, needsAuth ? dir.token : undefined);
    if (c.cookie) r.set('Cookie', c.cookie);
    const res = await (c.send ? r.send(c.send) : r);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/Invalid input|expected|received/i);
    conforms(res, c.method, specPath(c.path));
  });
});

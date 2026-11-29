/* global process, Buffer, URL, console */
// Gateway simulado para las pruebas E2E (DA-007): sirve `/api/auth`, `/api/catalog` y `/api/certificate` con datos fijos.
// No es un servicio real: lo arranca `playwright.config.ts` y solo escucha en 127.0.0.1.
import { createServer } from 'node:http';

const PORT = Number(process.env.FAKE_GATEWAY_PORT ?? 8099);

const category = (slug, name) => ({
  id: `00000000-0000-4000-8000-0000000000${slug.length}`,
  slug,
  name,
  description: name,
});
const CATS = [
  category('programacion', 'Programación'),
  category('bases-de-datos', 'Bases de datos'),
  category('redes', 'Redes'),
];
const course = (i, over = {}) => ({
  id: `11111111-1111-4111-8111-1111111111${String(i).padStart(2, '0')}`,
  slug: `curso-${i}`,
  title: `Curso de prueba ${i}`,
  category: CATS[i % 3],
  teacher: { id: '22222222-2222-4222-8222-222222222222', name: 'Dra. Rosa Quispe' },
  durationSeconds: 3600 + i * 600,
  modality: 'paid',
  priceCents: 4900 + i * 1000,
  currency: 'PEN',
  accessWindow: null,
  rating: { average: i % 4 === 0 ? null : 4 + (i % 2) * 0.5, count: i % 4 === 0 ? 0 : i },
  publishedAt: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
  ...over,
});
const COURSES = Array.from({ length: 15 }, (_, i) =>
  course(
    i + 1,
    i === 2
      ? {
          modality: 'free_limited',
          priceCents: null,
          accessWindow: {
            start: '2026-11-01T00:00:00Z',
            end: '2026-12-31T23:59:00Z',
            minProgressPct: 80,
            state: 'open',
          },
        }
      : {},
  ),
);
COURSES[0].title = 'Introducción a SQL';
COURSES[1].title = 'Programación en Python';

const detail = (c) => ({
  ...c,
  description: `Descripción del ${c.title}.\nAprenderás paso a paso.`,
  lessonCount: 3,
  sections: [
    {
      id: 's1',
      title: 'Fundamentos',
      position: 1,
      lessons: [
        { id: 'l1', title: 'Bienvenida', durationSeconds: 125, position: 1 },
        { id: 'l2', title: 'Instalación', durationSeconds: 600, position: 2 },
      ],
    },
    {
      id: 's2',
      title: 'Práctica',
      position: 2,
      lessons: [{ id: 'l3', title: 'Primer ejercicio', durationSeconds: 900, position: 1 }],
    },
  ],
});

// Estado de la cuenta de prueba
const state = {
  users: new Map(),
  verified: new Set(),
  sessions: new Set(),
  failures: 0,
  resets: new Set(),
};
const PASSWORD = 'clave-segura-123';
state.users.set('ana@unsch.edu.pe', {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Ana Quispe',
  email: 'ana@unsch.edu.pe',
  role: 'student',
  emailVerified: true,
  createdAt: '2026-11-01T00:00:00Z',
  password: PASSWORD,
});

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
};
const err = (res, status, code, message, extra = {}, headers = {}) =>
  json(res, status, { error: { code, message, ...extra } }, headers);
const readBody = (req) =>
  new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}'));
      } catch {
        resolve({});
      }
    });
  });
const cookieOf = (req) => /(?:^|; )refresh_token=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
const pub = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  emailVerified: u.emailVerified,
  createdAt: u.createdAt,
});

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const path = url.pathname;
  const q = url.searchParams;

  // ---- control de las pruebas
  if (path === '/__control/catalog-down')
    return json(res, 200, { ok: (state.catalogDown = q.get('on') === '1') });
  if (path === '/__control/reset') {
    state.catalogDown = false;
    state.sessions.clear();
    state.failures = 0;
    for (const email of [...state.users.keys()])
      if (email !== 'ana@unsch.edu.pe') state.users.delete(email);
    return json(res, 200, { ok: true });
  }

  // ---- catálogo
  if (path.startsWith('/api/catalog/')) {
    if (state.catalogDown)
      return err(res, 503, 'SERVICE_UNAVAILABLE', 'El catálogo no está disponible por ahora.');
    const rest = path.slice('/api/catalog'.length);
    if (rest === '/categories') return json(res, 200, { items: CATS });
    if (rest === '/courses') {
      let items = COURSES;
      const text = q.get('q')?.toLowerCase();
      if (text) items = items.filter((c) => c.title.toLowerCase().includes(text));
      if (q.get('category')) items = items.filter((c) => c.category.slug === q.get('category'));
      if (q.get('modality')) items = items.filter((c) => c.modality === q.get('modality'));
      if (q.get('minPrice'))
        items = items.filter((c) => (c.priceCents ?? 0) >= Number(q.get('minPrice')));
      if (q.get('maxPrice'))
        items = items.filter((c) => (c.priceCents ?? 0) <= Number(q.get('maxPrice')));
      if (q.get('minRating'))
        items = items.filter((c) => (c.rating.average ?? 0) >= Number(q.get('minRating')));
      if (q.get('sort') === 'newest')
        items = [...items].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
      if (q.get('sort') === 'price_asc')
        items = [...items].sort((a, b) => (a.priceCents ?? 0) - (b.priceCents ?? 0));
      const pageSize = Number(q.get('pageSize') ?? 12);
      const page = Number(q.get('page') ?? 1);
      return json(res, 200, {
        items: items.slice((page - 1) * pageSize, page * pageSize),
        page,
        pageSize,
        total: items.length,
      });
    }
    const m = /^\/courses\/([^/]+)(\/reviews)?$/.exec(rest);
    if (m) {
      const c = COURSES.find((x) => x.slug === decodeURIComponent(m[1]));
      if (!c) return err(res, 404, 'NOT_FOUND', 'El curso no existe');
      if (m[2]) {
        return json(res, 200, {
          items: c.rating.count
            ? [
                {
                  id: 'r1',
                  rating: 5,
                  comment: 'Excelente curso, muy claro.',
                  authorName: 'Luis Mamani',
                  createdAt: '2026-11-20T10:00:00Z',
                  editedAt: null,
                },
              ]
            : [],
          page: 1,
          pageSize: 5,
          total: c.rating.count ? 1 : 0,
          rating: c.rating,
        });
      }
      return json(res, 200, detail(c));
    }
    return err(res, 404, 'NOT_FOUND', 'No encontrado');
  }

  // ---- certificados
  if (path.startsWith('/api/certificate/certificates/verify/')) {
    const code = decodeURIComponent(path.split('/').pop());
    if (code === 'EIS-ABCD-EFGH-JKLM') {
      return json(res, 200, {
        valid: true,
        code,
        studentName: 'Ana Quispe Huamán',
        courseTitle: 'Introducción a SQL',
        teacherName: 'Dra. Rosa Quispe',
        completedAt: '2026-11-25T10:00:00Z',
        issuedAt: '2026-11-25T10:00:05Z',
        contentHash: 'a'.repeat(64),
      });
    }
    return err(res, 404, 'NOT_FOUND', 'No se encontró un certificado con ese código');
  }

  // ---- auth
  if (path.startsWith('/api/auth/')) {
    const rest = path.slice('/api/auth'.length);
    const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : {};
    if (rest === '/register' && req.method === 'POST') {
      if (state.users.has(body.email))
        return err(res, 409, 'CONFLICT', 'Ya existe una cuenta con ese correo');
      state.users.set(body.email, {
        id: '44444444-4444-4444-8444-444444444444',
        name: body.name,
        email: body.email,
        role: 'student',
        emailVerified: false,
        createdAt: new Date().toISOString(),
        password: body.password,
      });
      return json(res, 201, {
        id: '44444444-4444-4444-8444-444444444444',
        name: body.name,
        email: body.email,
      });
    }
    if (rest === '/verify-email' && req.method === 'POST') {
      if (body.token === 'token-valido') return void res.writeHead(204).end();
      return err(res, 410, 'TOKEN_EXPIRED', 'El enlace venció o ya se usó');
    }
    if (rest === '/verify-email/resend' && req.method === 'POST')
      return json(res, 202, { status: 'accepted' });
    if (rest === '/login' && req.method === 'POST') {
      const u = state.users.get(body.email);
      if (state.failures >= 3)
        return err(
          res,
          429,
          'ACCOUNT_LOCKED',
          'Cuenta bloqueada temporalmente por demasiados intentos.',
          {},
          { 'Retry-After': '900' },
        );
      if (!u || u.password !== body.password) {
        state.failures++;
        return err(res, 401, 'INVALID_CREDENTIALS', 'Correo o contraseña incorrectos');
      }
      state.failures = 0;
      const sid = `sess-${Math.random().toString(36).slice(2)}`;
      state.sessions.add(sid);
      return json(
        res,
        200,
        {
          accessToken: `tok-${sid}`,
          tokenType: 'Bearer',
          expiresIn: 900,
          user: pub(u),
          evictedSessions: [],
        },
        { 'Set-Cookie': `refresh_token=${sid}; Path=/api/auth; HttpOnly; SameSite=Strict` },
      );
    }
    if (rest === '/refresh' && req.method === 'POST') {
      const sid = cookieOf(req);
      if (!sid || !state.sessions.has(sid))
        return err(res, 401, 'UNAUTHORIZED', 'Debes iniciar sesión');
      return json(res, 200, { accessToken: `tok-${sid}`, tokenType: 'Bearer', expiresIn: 900 });
    }
    if (rest === '/me' && req.method === 'GET') {
      const sid = (req.headers.authorization ?? '').replace('Bearer tok-', '');
      if (!state.sessions.has(sid)) return err(res, 401, 'UNAUTHORIZED', 'Debes iniciar sesión');
      return json(res, 200, pub(state.users.get('ana@unsch.edu.pe')));
    }
    if (rest === '/logout' && req.method === 'POST') {
      state.sessions.delete((req.headers.authorization ?? '').replace('Bearer tok-', ''));
      return void res
        .writeHead(204, { 'Set-Cookie': 'refresh_token=; Path=/api/auth; Max-Age=0' })
        .end();
    }
    if (rest === '/password/forgot' && req.method === 'POST')
      return json(res, 202, { status: 'accepted' });
    if (rest === '/password/reset' && req.method === 'POST') {
      if (body.token !== 'token-reset')
        return err(res, 410, 'TOKEN_EXPIRED', 'El enlace venció o ya se usó');
      if (typeof body.password !== 'string' || body.password.length < 10)
        return err(res, 400, 'VALIDATION_ERROR', 'Los datos enviados no son válidos', {
          details: [
            { campo: 'body.password', motivo: 'La contraseña debe tener al menos 10 caracteres' },
          ],
        });
      return void res.writeHead(204).end();
    }
    return err(res, 404, 'NOT_FOUND', 'No encontrado');
  }

  err(res, 404, 'NOT_FOUND', 'No encontrado');
});

server.listen(PORT, '127.0.0.1', () => console.log(`gateway simulado en :${PORT}`));

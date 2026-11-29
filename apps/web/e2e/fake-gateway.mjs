/* global process, Buffer, URL, console, setTimeout */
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
  userSessions: [],
  evicted: new Set(),
  failures: 0,
  resets: new Set(),
  idem: new Map(),
  charges: 0,
  purchases: [],
  enrollments: [],
  positions: new Map(),
  heartbeats: [],
  questions: 0,
  certificate: false,
  pendingPolls: 0,
};
const lessonDurations = { l1: 125, l2: 600, l3: 900 };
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
    state.userSessions = [];
    state.evicted.clear();
    state.idem.clear();
    state.charges = 0;
    state.purchases = [];
    state.enrollments = [];
    state.positions.clear();
    state.heartbeats = [];
    state.questions = 0;
    state.certificate = false;
    state.pendingPolls = 0;
    state.failures = 0;
    for (const email of [...state.users.keys()])
      if (email !== 'ana@unsch.edu.pe') state.users.delete(email);
    return json(res, 200, { ok: true });
  }

  if (path === '/__control/state')
    return json(res, 200, {
      charges: state.charges,
      purchases: state.purchases.length,
      heartbeats: state.heartbeats,
      enrollments: state.enrollments.length,
    });
  if (path === '/__control/issue-certificate')
    return json(res, 200, { ok: (state.certificate = true) });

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

  // ---- servicios autenticados (compra, progreso, asistente, certificados)
  const authedSid = () => {
    const sid = (req.headers.authorization ?? '').replace('Bearer tok-', '');
    if (state.evicted.has(sid))
      return (
        err(
          res,
          401,
          'SESSION_EVICTED',
          'Tu sesión se cerró porque iniciaste sesión en otro dispositivo.',
        ),
        null
      );
    if (!state.sessions.has(sid))
      return (err(res, 401, 'UNAUTHORIZED', 'Debes iniciar sesión'), null);
    return sid;
  };
  const courseById = (id) => COURSES.find((c) => c.id === id);
  const view = (p) => ({
    id: p.id,
    courseId: p.courseId,
    courseSlug: p.courseSlug,
    currency: 'PEN',
    originalAmountCents: p.originalAmountCents,
    amountCents: p.amountCents,
    couponCode: p.couponCode,
    status: p.status,
    rejectReason: p.rejectReason,
    createdAt: p.createdAt,
  });
  const enrollmentView = (e) => ({
    id: e.id,
    courseId: e.courseId,
    courseSlug: e.courseSlug,
    type: e.type,
    expiresAt: e.expiresAt,
    hasAccess: !e.expiresAt || new Date(e.expiresAt) > new Date(),
    createdAt: e.createdAt,
  });

  if (path.startsWith('/api/purchase/')) {
    if (!authedSid()) return;
    const rest = path.slice('/api/purchase'.length);
    const body = req.method === 'POST' ? await readBody(req) : {};
    if (rest === '/purchases/quote' && req.method === 'POST') {
      const c = COURSES.find((x) => x.slug === body.courseSlug);
      if (!c || c.modality !== 'paid')
        return err(
          res,
          422,
          'COURSE_NOT_PAID',
          'Este curso es gratuito: usa la inscripción gratuita',
        );
      let pct = 0;
      if (body.couponCode) {
        if (String(body.couponCode).toUpperCase() !== 'VERANO25')
          return err(res, 409, 'COUPON_NOT_FOUND', 'El cupón no existe');
        pct = 25;
      }
      return json(res, 200, {
        courseSlug: c.slug,
        currency: 'PEN',
        originalAmountCents: c.priceCents,
        discountPct: pct,
        amountCents: Math.round((c.priceCents * (100 - pct)) / 100),
      });
    }
    if (rest === '/purchases' && req.method === 'POST') {
      const key = req.headers['idempotency-key'];
      if (!key) return err(res, 400, 'VALIDATION_ERROR', 'Falta una Idempotency-Key válida');
      if (state.idem.has(key)) {
        const prev = state.idem.get(key);
        return json(res, prev.status === 201 ? 200 : prev.status, prev.body, {
          'Idempotent-Replayed': 'true',
        });
      }
      const c = COURSES.find((x) => x.slug === body.courseSlug);
      if (!c) return err(res, 404, 'NOT_FOUND', 'El curso no está disponible');
      if (state.enrollments.some((e) => e.courseSlug === c.slug))
        return err(res, 409, 'ALREADY_ENROLLED', 'Ya estás inscrito en este curso');
      const pct = body.couponCode && String(body.couponCode).toUpperCase() === 'VERANO25' ? 25 : 0;
      const p = {
        id: `99999999-9999-4999-8999-99999999990${state.purchases.length + 1}`,
        courseId: c.id,
        courseSlug: c.slug,
        originalAmountCents: c.priceCents,
        amountCents: Math.round((c.priceCents * (100 - pct)) / 100),
        couponCode: pct ? 'VERANO25' : null,
        status: 'PAID',
        rejectReason: null,
        createdAt: new Date().toISOString(),
      };
      const enroll = () => {
        const e = {
          id: `88888888-8888-4888-8888-88888888880${state.enrollments.length + 1}`,
          courseId: c.id,
          courseSlug: c.slug,
          type: 'PAID',
          expiresAt: null,
          createdAt: new Date().toISOString(),
        };
        state.enrollments.push(e);
        return e;
      };
      let result;
      if (body.paymentToken === 'tok_declined') {
        state.charges++;
        p.status = 'REJECTED';
        p.rejectReason = 'Fondos insuficientes';
        state.purchases.push(p);
        result = {
          status: 402,
          body: {
            error: {
              code: 'PAYMENT_REJECTED',
              message: 'Tu pago fue rechazado: Fondos insuficientes',
              details: { purchase: view(p) },
            },
          },
        };
      } else if (body.paymentToken === 'tok_timeout') {
        state.charges++;
        p.status = 'PENDING';
        state.purchases.push(p);
        state.pendingPolls = 0;
        result = { status: 202, body: { purchase: view(p), enrollment: null } };
      } else {
        state.charges++;
        state.purchases.push(p);
        result = { status: 201, body: { purchase: view(p), enrollment: enrollmentView(enroll()) } };
      }
      state.idem.set(key, result);
      return json(res, result.status, result.body);
    }
    if (rest === '/purchases/me' && req.method === 'GET') {
      const items = [...state.purchases].reverse().map(view);
      return json(res, 200, { items, page: 1, pageSize: 10, total: items.length });
    }
    const pm = /^\/purchases\/([^/]+)$/.exec(rest);
    if (pm && req.method === 'GET') {
      const p = state.purchases.find((x) => x.id === pm[1]);
      if (!p) return err(res, 404, 'NOT_FOUND', 'La compra no existe');
      if (p.status === 'PENDING' && ++state.pendingPolls >= 2) {
        p.status = 'PAID';
        state.enrollments.push({
          id: '88888888-8888-4888-8888-888888888899',
          courseId: p.courseId,
          courseSlug: p.courseSlug,
          type: 'PAID',
          expiresAt: null,
          createdAt: new Date().toISOString(),
        });
      }
      return json(res, 200, view(p));
    }
    if (rest === '/enrollments/free' && req.method === 'POST') {
      const c = COURSES.find((x) => x.slug === body.courseSlug);
      if (!c || c.modality !== 'free_limited')
        return err(res, 422, 'COURSE_NOT_FREE', 'Este curso no es gratuito: debes comprarlo');
      let e = state.enrollments.find((x) => x.courseSlug === c.slug);
      const created = !e;
      if (!e) {
        e = {
          id: '88888888-8888-4888-8888-888888888801',
          courseId: c.id,
          courseSlug: c.slug,
          type: 'FREE',
          expiresAt: c.accessWindow.end,
          createdAt: new Date().toISOString(),
        };
        state.enrollments.push(e);
      }
      return json(res, created ? 201 : 200, enrollmentView(e));
    }
    if (rest === '/enrollments/me' && req.method === 'GET')
      return json(res, 200, { items: state.enrollments.map(enrollmentView) });
    return err(res, 404, 'NOT_FOUND', 'No encontrado');
  }

  if (path.startsWith('/api/progress/')) {
    if (!authedSid()) return;
    const rest = path.slice('/api/progress'.length);
    const body = req.method === 'POST' ? await readBody(req) : {};
    const pm = /^\/playback\/courses\/([^/]+)\/lessons\/([^/]+)$/.exec(rest);
    if (pm && req.method === 'POST') {
      const c = courseById(pm[1]);
      if (!c || !state.enrollments.some((e) => e.courseId === c.id))
        return err(
          res,
          403,
          'NO_ACCESS',
          'No tienes acceso a este curso. Inscríbete o renueva tu acceso para ver las clases.',
        );
      const pos = state.positions.get(pm[2]) ?? 0;
      const completed = pos >= 0.9 * (lessonDurations[pm[2]] ?? 600);
      return json(res, 200, {
        lessonId: pm[2],
        url: '/fake-video.mp4',
        embedUrl: '/fake-video.mp4',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        resumePositionSeconds: completed ? 0 : pos,
        completed,
      });
    }
    if (rest === '/progress/heartbeat' && req.method === 'POST') {
      state.heartbeats.push({ lessonId: body.lessonId, positionSeconds: body.positionSeconds });
      state.positions.set(body.lessonId, body.positionSeconds);
      return void res.writeHead(204).end();
    }
    const cm = /^\/progress\/courses\/([^/]+)$/.exec(rest);
    if (cm && req.method === 'GET') {
      const lessons = ['l1', 'l2', 'l3'].map((id, i) => ({
        lessonId: id,
        position: i + 1,
        durationSeconds: lessonDurations[id],
        positionSeconds: state.positions.get(id) ?? 0,
        completed: (state.positions.get(id) ?? 0) >= 0.9 * lessonDurations[id],
      }));
      const done = lessons.filter((l) => l.completed).length;
      return json(res, 200, {
        courseId: cm[1],
        totalLessons: 3,
        completedLessons: done,
        progressPct: Math.floor((done * 100) / 3),
        minProgressPct: 75,
        courseCompleted: done >= 3 * 0.75,
        lessons,
      });
    }
    return err(res, 404, 'NOT_FOUND', 'No encontrado');
  }

  if (path.startsWith('/api/ai-assistant/')) {
    if (!authedSid()) return;
    const body = req.method === 'POST' ? await readBody(req) : {};
    if (/^\/api\/ai-assistant\/ai\/lessons\/[^/]+\/chat$/.test(path) && req.method === 'POST') {
      state.questions++;
      if (state.questions > 3)
        return err(
          res,
          429,
          'RATE_LIMITED',
          'Llegaste al límite de 20 mensajes por hora. Podrás preguntar de nuevo en 30 min.',
          {},
          { 'Retry-After': '1800' },
        );
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      const q = String(body.question ?? '').toLowerCase();
      if (q.includes('caida')) {
        send('error', {
          code: 'ASSISTANT_UNAVAILABLE',
          message:
            'El asistente no está disponible por ahora. Puedes seguir viendo la clase con normalidad e intentar de nuevo en unos minutos.',
        });
        return void res.end();
      }
      if (q.includes('ceviche')) {
        send('token', { text: 'Ese tema no se trató en esta clase.' });
        send('done', { citations: [], cached: false });
        return void res.end();
      }
      const parts = [
        'Según la clase, ',
        'primero se instala ',
        'el entorno [02:05]',
        ' y luego se escribe el primer programa.',
      ];
      for (const t of parts) {
        send('token', { text: t });
        await new Promise((r) => setTimeout(r, 120));
      }
      send('done', { citations: [{ startSeconds: 125, label: '02:05' }], cached: false });
      return void res.end();
    }
    return err(res, 404, 'NOT_FOUND', 'No encontrado');
  }

  if (path.startsWith('/api/certificate/certificates/') && !path.includes('/verify/')) {
    if (!authedSid()) return;
    if (path.endsWith('/certificates/me')) {
      return json(res, 200, {
        items: state.certificate
          ? [
              {
                code: 'EIS-ABCD-EFGH-JKLM',
                courseId: COURSES[0].id,
                courseTitle: 'Introducción a SQL',
                teacherName: 'Dra. Rosa Quispe',
                completedAt: '2026-11-25T10:00:00Z',
                issuedAt: '2026-11-25T10:00:05Z',
              },
            ]
          : [],
      });
    }
    if (path.endsWith('/EIS-ABCD-EFGH-JKLM/pdf') && state.certificate) {
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      return void res.end('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
    }
    return err(res, 404, 'NOT_FOUND', 'No se encontró un certificado con ese código');
  }

  // ---- certificados (verificación pública)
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
      const evictedSessions = [];
      while (state.userSessions.length >= 2) {
        const old = state.userSessions.shift();
        state.sessions.delete(old.id);
        state.evicted.add(old.id);
        evictedSessions.push({ id: old.id, device: old.device, createdAt: old.createdAt });
      }
      state.userSessions.push({
        id: sid,
        email: u.email,
        device: body.deviceName ?? 'Navegador web',
        createdAt: new Date().toISOString(),
      });
      state.sessions.add(sid);
      return json(
        res,
        200,
        {
          accessToken: `tok-${sid}`,
          tokenType: 'Bearer',
          expiresIn: 900,
          user: pub(u),
          evictedSessions,
        },
        { 'Set-Cookie': `refresh_token=${sid}; Path=/api/auth; HttpOnly; SameSite=Strict` },
      );
    }
    if (rest === '/refresh' && req.method === 'POST') {
      const sid = cookieOf(req);
      if (sid && state.evicted.has(sid))
        return err(
          res,
          401,
          'SESSION_EVICTED',
          'Tu sesión se cerró porque iniciaste sesión en otro dispositivo.',
        );
      if (!sid || !state.sessions.has(sid))
        return err(res, 401, 'UNAUTHORIZED', 'Debes iniciar sesión');
      return json(res, 200, { accessToken: `tok-${sid}`, tokenType: 'Bearer', expiresIn: 900 });
    }
    if (rest === '/me' && req.method === 'GET') {
      const sid = (req.headers.authorization ?? '').replace('Bearer tok-', '');
      if (state.evicted.has(sid))
        return err(
          res,
          401,
          'SESSION_EVICTED',
          'Tu sesión se cerró porque iniciaste sesión en otro dispositivo.',
        );
      if (!state.sessions.has(sid)) return err(res, 401, 'UNAUTHORIZED', 'Debes iniciar sesión');
      return json(
        res,
        200,
        pub(
          state.users.get(
            state.userSessions.find((x) => x.id === sid)?.email ?? 'ana@unsch.edu.pe',
          ),
        ),
      );
    }
    if (rest === '/logout' && req.method === 'POST') {
      const out = (req.headers.authorization ?? '').replace('Bearer tok-', '');
      state.sessions.delete(out);
      state.userSessions = state.userSessions.filter((x) => x.id !== out);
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

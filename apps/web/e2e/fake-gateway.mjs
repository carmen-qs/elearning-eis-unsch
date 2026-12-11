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
  status: 'published',
  available: true,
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
// Spec 017 (US5): un curso «Próximamente» desde el inicio (las páginas públicas se guardan en caché en e2e).
const COMING_SOON = COURSES[11];
Object.assign(COMING_SOON, {
  title: 'Ciberseguridad básica',
  status: 'coming_soon',
  available: false,
  publishedAt: null,
});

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
  // Spec 015: reproducción firmada (vigencia, llamadas y clases sin video o en proceso)
  playback: { ttlSeconds: 900, calls: 0, video: {} },
};
const ANA_ID = '33333333-3333-4333-8333-333333333333';
const TEACHER_ID = '22222222-2222-4222-8222-222222222222';
const DIRECTOR_ID = '55555555-5555-4555-8555-555555555555';
for (const [email, id, name, role] of [
  ['docente@unsch.edu.pe', TEACHER_ID, 'Dra. Rosa Quispe', 'teacher'],
  ['direccion@unsch.edu.pe', DIRECTOR_ID, 'Dirección EIS', 'director'],
])
  state.users.set(email, {
    id,
    name,
    email,
    role,
    emailVerified: true,
    createdAt: '2026-11-01T00:00:00Z',
    password: 'clave-segura-123',
  });
const KEEP_USERS = new Set(['ana@unsch.edu.pe', 'docente@unsch.edu.pe', 'direccion@unsch.edu.pe']);
const initialAdmin = () => ({
  // Spec 015: video por clase { [lessonId]: { video, pending, lastRejection, fileName } }
  videos: {
    l1: {
      video: { durationSeconds: 125, readyAt: '2026-11-10T10:00:00Z' },
      pending: null,
      lastRejection: null,
    },
  },
  // Spec 015 (US3): subtítulos por clase
  captions: {
    l1: {
      status: 'failed',
      attempts: 6,
      nextAttemptAt: null,
      lastError: 'HTTP 503: el proveedor de transcripción no respondió',
    },
  },
  managed: [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      slug: 'curso-1',
      title: 'Introducción a SQL',
      status: 'published',
      version: 1,
      rejectionReason: null,
      hasPendingChange: false,
      updatedAt: '2026-11-10T10:00:00Z',
      description: 'Curso publicado de SQL.',
      category: CATS[1],
      modality: 'paid',
      priceCents: 4900,
      accessWindow: null,
      durationSeconds: 1625,
      sections: [
        {
          id: 'sp1',
          title: 'Fundamentos',
          position: 1,
          lessons: [{ id: 'l1', title: 'Bienvenida', durationSeconds: 125, position: 1 }],
        },
      ],
      pendingChange: null,
      lastChangeDecision: null,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      slug: 'curso-pendiente',
      title: 'Redes para principiantes',
      status: 'in_review',
      version: 1,
      rejectionReason: null,
      hasPendingChange: false,
      updatedAt: '2026-11-12T10:00:00Z',
      description: 'Conceptos básicos de redes.',
      category: CATS[2],
      modality: 'paid',
      priceCents: 6900,
      accessWindow: null,
      durationSeconds: 1800,
      sections: [
        {
          id: 'ss1',
          title: 'Capas',
          position: 1,
          lessons: [{ id: 'sl1', title: 'Modelo OSI', durationSeconds: 900, position: 1 }],
        },
      ],
      pendingChange: null,
      lastChangeDecision: null,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      slug: 'curso-pendiente-2',
      title: 'Algoritmos avanzados',
      status: 'in_review',
      version: 1,
      rejectionReason: null,
      hasPendingChange: false,
      updatedAt: '2026-11-13T10:00:00Z',
      description: 'Grafos y programación dinámica.',
      category: CATS[0],
      modality: 'paid',
      priceCents: 7900,
      accessWindow: null,
      durationSeconds: 1800,
      sections: [],
      pendingChange: null,
      lastChangeDecision: null,
    },
  ],
  submissions: [
    ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'sub-1', '2026-11-12T10:00:00Z'],
    ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'sub-2', '2026-11-13T10:00:00Z'],
  ],
  coupons: [],
  hiddenReviews: new Set(),
  roleChanges: [],
  // Spec 017 (US2): invitaciones { id, name, email, status, token, ... } y docentes sin cursos
  invitations: [],
  // Spec 017 (US1): postulaciones { ...TeacherApplication, userEmail }
  applications: [],
  // Spec 017 (US4): historial de incorporación y auditoría de cursos
  events: [],
  audit: [],
  extraTeachers: [
    {
      id: '66666666-6666-4666-8666-666666666666',
      name: 'Pedro Sin Cursos',
      email: 'pedro@unsch.edu.pe',
      since: '2026-11-20T10:00:00Z',
    },
  ],
});
state.admin = initialAdmin();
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

  // ---- almacenamiento simulado (spec 015): PUT prefirmado desde el navegador, con CORS como S3/MinIO
  if (path.startsWith('/__s3/')) {
    const cors = {
      'Access-Control-Allow-Origin': req.headers.origin ?? '*',
      'Access-Control-Allow-Methods': 'PUT',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Expose-Headers': 'ETag',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      return res.end();
    }
    let bytes = 0;
    req.on('data', (c) => (bytes += c.length));
    req.on('end', () => {
      res.writeHead(200, { ...cors, ETag: `"etag-${bytes}"` });
      res.end();
    });
    return;
  }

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
    state.playback = { ttlSeconds: 900, calls: 0, video: {} };
    state.manualCompletions = [];
    state.failures = 0;
    state.complaints = [];
    for (const email of [...state.users.keys()])
      if (!KEEP_USERS.has(email)) state.users.delete(email);
    state.admin = initialAdmin();
    state.users.get('ana@unsch.edu.pe').role = 'student';
    for (const c of COURSES) c.teacher = { id: TEACHER_ID, name: 'Dra. Rosa Quispe' };
    CATS.length = 3;
    return json(res, 200, { ok: true });
  }

  // Spec 015: ?ttl=70 acorta la vigencia; ?lesson=l2&video=none|processing|ready cambia el video de una clase
  if (path === '/__control/playback') {
    if (q.get('ttl')) state.playback.ttlSeconds = Number(q.get('ttl'));
    if (q.get('lesson')) state.playback.video[q.get('lesson')] = q.get('video') ?? 'ready';
    return json(res, 200, { ok: true });
  }
  if (path === '/__control/state')
    return json(res, 200, {
      charges: state.charges,
      purchases: state.purchases.length,
      heartbeats: state.heartbeats,
      enrollments: state.enrollments.length,
      playbackCalls: state.playback.calls,
    });
  if (path === '/__control/admin-state')
    return json(res, 200, {
      statuses: state.admin.managed.map((c) => `${c.title}:${c.status}`),
      reviewPlaybackCalls: state.playback.reviewCalls ?? 0,
      manualCompletions: state.manualCompletions ?? [],
      roleChanges: state.admin.roleChanges,
      hidden: [...state.admin.hiddenReviews],
    });
  // Spec 017: token en claro de la última invitación (solo pruebas; el real solo viaja por correo)
  if (path === '/__control/last-invitation')
    return json(res, 200, { token: state.admin.invitations.at(-1)?.token ?? null });
  if (path === '/__control/issue-certificate')
    return json(res, 200, { ok: (state.certificate = true) });

  // ---- docente y Dirección (catálogo, compra, progreso, auth, asistente)
  const roleOf = () => {
    const sid = (req.headers.authorization ?? '').replace('Bearer tok-', '');
    const email = state.userSessions.find((x) => x.id === sid)?.email;
    return email ? state.users.get(email)?.role : undefined;
  };
  const adminPath =
    /^\/api\/catalog\/(teacher|director)\//.test(path) ||
    /^\/api\/(progress|ai-assistant)\/(teacher|admin)\//.test(path) ||
    /^\/api\/purchase\/(admin|coupons)/.test(path) ||
    /^\/api\/auth\/(admin|security-events|users\/|director\/)/.test(path) ||
    (/^\/api\/catalog\/(categories|reviews\/)/.test(path) && req.method !== 'GET');
  if (adminPath) {
    const role = roleOf();
    if (!role) return err(res, 401, 'UNAUTHORIZED', 'Debes iniciar sesión');
    const need =
      /\/(director|admin)\/|^\/api\/purchase|^\/api\/auth|^\/api\/catalog\/(categories|reviews)/.test(
        path,
      )
        ? 'director'
        : 'teacher';
    if (role !== need && !(need === 'teacher' && role === 'director'))
      return err(res, 403, 'FORBIDDEN', 'No tienes permiso para esta acción');
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method ?? '') ? await readBody(req) : {};
    const a = state.admin;
    a.videos ??= {};
    const find = (id) => a.managed.find((c) => c.id === id);
    // Spec 015 (FR-028): clases sin video listo
    const withoutVideo = (c) =>
      c.sections.flatMap((x) => x.lessons).filter((l) => !a.videos[l.id]?.video).length;
    const summary = (c) => ({
      id: c.id,
      slug: c.slug,
      title: c.title,
      status: c.status,
      version: c.version,
      rejectionReason: c.rejectionReason,
      hasPendingChange: c.hasPendingChange,
      updatedAt: c.updatedAt,
    });
    // Spec 017 (US3): cada curso es de su docente (por defecto, la docente de prueba).
    const ownerOf = (c) => c.teacher ?? { id: TEACHER_ID, name: 'Dra. Rosa Quispe' };
    const meId = () => {
      const sid = (req.headers.authorization ?? '').replace('Bearer tok-', '');
      const email = state.userSessions.find((x) => x.id === sid)?.email;
      return email ? state.users.get(email)?.id : undefined;
    };
    if (path === '/api/catalog/teacher/courses' && req.method === 'GET')
      return json(res, 200, {
        items: a.managed.filter((c) => ownerOf(c).id === meId()).map(summary),
      });
    if (path === '/api/catalog/director/courses' && req.method === 'GET') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      const st = url.searchParams.get('status');
      return json(res, 200, {
        items: a.managed
          .filter((c) => !st || c.status === st)
          .filter(
            (c) =>
              !q || c.title.toLowerCase().includes(q) || ownerOf(c).name.toLowerCase().includes(q),
          )
          .map((c) => ({ ...summary(c), teacher: ownerOf(c) })),
        nextCursor: null,
      });
    }
    // Spec 017 (US5): publicar, «Próximamente» o retirar.
    const sm = /^\/api\/catalog\/director\/courses\/([^/]+)\/status$/.exec(path);
    if (sm && req.method === 'POST') {
      const c = a.managed.find((x) => x.id === sm[1]);
      if (!c) return err(res, 404, 'NOT_FOUND', 'El curso no existe');
      const next = {
        publish: { coming_soon: 'published' },
        coming_soon: { published: 'coming_soon' },
        retire: { published: 'draft', coming_soon: 'draft', in_review: 'draft' },
      }[body.action]?.[c.status];
      if (!body.action)
        return err(res, 400, 'VALIDATION_ERROR', 'Los datos enviados no son válidos');
      if (body.action === 'retire') {
        const r = String(body.reason ?? '').trim();
        if (r.length < 10 || r.length > 500)
          return err(res, 400, 'VALIDATION_ERROR', 'Los datos enviados no son válidos', {
            details: [
              {
                campo: 'reason',
                motivo: 'Indica el motivo del retiro (entre 10 y 500 caracteres)',
              },
            ],
          });
      }
      if (!next) return err(res, 409, 'INVALID_TRANSITION', 'Ese cambio de estado no es posible');
      a.audit.unshift({
        id: String(a.audit.length + 1),
        action: body.action === 'retire' ? 'course.retired' : 'course.status_changed',
        actorId: DIRECTOR_ID,
        courseId: c.id,
        courseTitle: c.title,
        before: { status: c.status },
        after: {
          status: next,
          ...(body.action === 'retire' ? { reason: body.reason.trim() } : {}),
        },
        createdAt: new Date().toISOString(),
      });
      c.status = next;
      c.version += 1;
      if (body.action === 'retire') a.submissions = a.submissions.filter((x) => x[0] !== c.id);
      return json(res, 200, { ...c, teacher: ownerOf(c), lessonsWithoutVideo: withoutVideo(c) });
    }
    const tm = /^\/api\/catalog\/director\/courses\/([^/]+)\/transfer$/.exec(path);
    if (tm && req.method === 'POST') {
      const c = a.managed.find((x) => x.id === tm[1]);
      if (!c) return err(res, 404, 'NOT_FOUND', 'El curso no existe');
      if (ownerOf(c).id === body.teacherId)
        return err(res, 409, 'SAME_TEACHER', 'El curso ya pertenece a ese docente');
      const target = [
        ...[...state.users.values()]
          .filter((u) => u.role === 'teacher')
          .map((u) => ({ id: u.id, name: u.name })),
        ...a.extraTeachers.map((t) => ({ id: t.id, name: t.name })),
      ].find((t) => t.id === body.teacherId);
      if (!target) return err(res, 422, 'TARGET_NOT_TEACHER', 'La cuenta de destino no es docente');
      a.audit.unshift({
        id: String(a.audit.length + 1),
        action: 'course.transferred',
        actorId: DIRECTOR_ID,
        courseId: c.id,
        courseTitle: c.title,
        before: { teacherId: ownerOf(c).id, teacherName: ownerOf(c).name },
        after: { teacherId: target.id, teacherName: target.name },
        createdAt: new Date().toISOString(),
      });
      c.teacher = target;
      c.version += 1;
      const pub = COURSES.find((x) => x.slug === c.slug);
      if (pub) pub.teacher = { ...target };
      return json(res, 200, { ...c, teacher: target, lessonsWithoutVideo: withoutVideo(c) });
    }
    if (path === '/api/catalog/teacher/courses' && req.method === 'POST') {
      const id = `bbbbbbbb-bbbb-4bbb-8bbb-${String(a.managed.length).padStart(12, '0')}`;
      const c = {
        ...summary({
          ...body,
          id,
          slug: `nuevo-${a.managed.length}`,
          status: 'draft',
          version: 1,
          rejectionReason: null,
          hasPendingChange: false,
          updatedAt: new Date().toISOString(),
        }),
        description: body.description ?? '',
        category: CATS.find((x) => x.id === body.categoryId) ?? CATS[0],
        modality: body.modality,
        priceCents: body.priceCents ?? null,
        accessWindow: null,
        durationSeconds: 0,
        sections: [],
        pendingChange: null,
        lastChangeDecision: null,
      };
      a.managed.push(c);
      return json(res, 201, c);
    }
    // Spec 015 (US3): estado y reintento de subtítulos
    let cm2 = /^\/api\/ai-assistant\/teacher\/courses\/([^/]+)\/captions$/.exec(path);
    if (cm2 && req.method === 'GET') {
      const c = find(cm2[1]);
      const ids = c ? c.sections.flatMap((x) => x.lessons.map((l) => l.id)) : [];
      return json(res, 200, {
        lessons: ids
          .filter((id) => a.captions[id])
          .map((id) => ({ lessonId: id, ...a.captions[id] })),
      });
    }
    cm2 =
      /^\/api\/ai-assistant\/teacher\/courses\/([^/]+)\/lessons\/([^/]+)\/captions\/retry$/.exec(
        path,
      );
    if (cm2 && req.method === 'POST') {
      const cap = a.captions[cm2[2]];
      if (!cap) return err(res, 404, 'NOT_FOUND', 'Esta clase no tiene subtítulos en proceso');
      if (cap.status !== 'failed')
        return err(
          res,
          409,
          'CAPTIONS_NOT_FAILED',
          'Solo se pueden reintentar subtítulos que fallaron',
        );
      Object.assign(cap, {
        status: 'pending',
        attempts: 0,
        nextAttemptAt: new Date().toISOString(),
        lastError: null,
      });
      return json(res, 202, { status: 'pending' });
    }
    // Spec 015: subida directa del video de una clase (contracts/catalog-video-upload.md)
    let vm = /^\/api\/catalog\/teacher\/courses\/([^/]+)\/videos$/.exec(path);
    if (vm && req.method === 'GET') {
      const c = find(vm[1]);
      if (!c) return err(res, 404, 'NOT_FOUND', 'El curso no existe');
      const lessons = c.sections
        .flatMap((x) => x.lessons)
        .map((l) => {
          const v = (a.videos[l.id] ??= { video: null, pending: null, lastRejection: null });
          // El «procesamiento» termina en la siguiente consulta.
          if (v.pending?.status === 'processing') {
            if (v.polls++ >= 1) {
              if (/rechazo/.test(v.fileName)) {
                v.lastRejection = {
                  reason:
                    'Formato de video no compatible: usa MP4 (H.264 + AAC) o WebM (VP9/AV1 + Opus)',
                  at: new Date().toISOString(),
                };
              } else {
                v.video = { durationSeconds: v.duration, readyAt: new Date().toISOString() };
                v.lastRejection = null;
              }
              v.pending = null;
            }
          }
          return {
            lessonId: l.id,
            video: v.video
              ? { status: 'ready', ...v.video }
              : { status: 'none', durationSeconds: null, readyAt: null },
            pending: v.pending ? { uploadId: v.pending.uploadId, status: v.pending.status } : null,
            lastRejection: v.lastRejection,
          };
        });
      return json(res, 200, { lessons });
    }
    vm =
      /^\/api\/catalog\/teacher\/courses\/([^/]+)\/lessons\/([^/]+)\/video(?:\/uploads(?:\/([a-f0-9]{32})(?:\/(complete|parts))?)?)?$/.exec(
        path,
      );
    if (vm) {
      const [, , lessonId, uploadId, action] = vm;
      const v = (a.videos[lessonId] ??= { video: null, pending: null, lastRejection: null });
      if (!uploadId && path.endsWith('/uploads') && req.method === 'POST') {
        if (!['video/mp4', 'video/webm'].includes(body.contentType))
          return err(res, 422, 'VIDEO_TYPE', 'Solo se aceptan videos MP4 o WebM');
        const id = String(Object.keys(a.videos).length + Date.now())
          .padStart(32, '0')
          .slice(-32);
        Object.assign(v, {
          pending: { uploadId: id, status: 'uploading' },
          fileName: body.fileName,
          duration: body.durationSeconds,
          polls: 0,
        });
        return json(res, 201, {
          uploadId: id,
          mode: 'single',
          url: `http://127.0.0.1:${PORT}/__s3/${id}`,
          headers: { 'Content-Type': body.contentType },
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      if (action === 'complete' && req.method === 'POST') {
        if (v.pending?.uploadId !== uploadId)
          return err(res, 409, 'UPLOAD_CLOSED', 'Esta subida ya no está en curso.');
        v.pending.status = 'processing';
        return json(res, 202, { status: 'processing' });
      }
      if (uploadId && req.method === 'DELETE') {
        v.pending = null;
        res.writeHead(204);
        return res.end();
      }
      if (!uploadId && req.method === 'DELETE') {
        v.video = null;
        res.writeHead(204);
        return res.end();
      }
    }
    // Spec 017 (US7): en un curso publicado los cambios van a una versión en borrador.
    let m = /^\/api\/catalog\/teacher\/courses\/([^/]+)\/draft$/.exec(path);
    if (m && req.method === 'DELETE') {
      const c = find(m[1]);
      if (c?.draft?.status === 'in_review')
        return err(res, 409, 'DRAFT_IN_REVIEW', 'El borrador está en revisión: retíralo antes');
      if (c) {
        Object.assign(c, c.liveCopy ?? {});
        c.draft = null;
        c.liveCopy = null;
      }
      res.writeHead(204);
      return res.end();
    }
    m = /^\/api\/catalog\/teacher\/courses\/([^/]+)(?:\/(submit|withdraw))?$/.exec(path);
    const live = (c) => c.status === 'published' || c.status === 'coming_soon';
    if (m) {
      const c = find(m[1]);
      if (!c) return err(res, 404, 'NOT_FOUND', 'El curso no existe');
      c.draft ??= null;
      if (!m[2] && req.method === 'PATCH' && live(c)) {
        if (c.draft?.status === 'in_review')
          return err(res, 409, 'COURSE_LOCKED', 'El curso está en revisión y no se puede editar');
        c.liveCopy ??= { title: c.title, priceCents: c.priceCents };
        if (body.title) c.title = body.title;
        if (body.priceCents !== undefined) c.priceCents = body.priceCents;
        c.draft = {
          status: 'editing',
          lastRejectionReason: c.draft?.lastRejectionReason ?? null,
          updatedAt: new Date().toISOString(),
        };
      } else if (m[2] === 'submit' && live(c)) {
        if (!c.draft) return err(res, 409, 'INVALID_STATE', 'No hay cambios para enviar');
        c.draft.status = 'in_review';
        a.submissions.push([
          c.id,
          `sub-${a.submissions.length + 1}`,
          new Date().toISOString(),
          'change',
        ]);
      } else if (m[2] === 'withdraw' && live(c)) {
        if (c.draft) c.draft.status = 'editing';
        a.submissions = a.submissions.filter((x) => x[0] !== c.id);
      } else if (m[2] === 'submit') {
        c.status = 'in_review';
        a.submissions.push([c.id, `sub-${a.submissions.length + 1}`, new Date().toISOString()]);
      }
      if (m[2] === 'withdraw') {
        c.status = 'draft';
        a.submissions = a.submissions.filter((x) => x[0] !== c.id);
      }
      return json(res, 200, { ...c, lessonsWithoutVideo: withoutVideo(c) });
    }
    m = /^\/api\/progress\/teacher\/courses\/([^/]+)\/stats$/.exec(path);
    if (m)
      return json(res, 200, {
        title: find(m[1])?.title ?? 'Curso',
        totalLessons: 3,
        enrolled: 12,
        learners: 9,
        completedCourse: 4,
        averageProgressPct: 57,
        lessons: [
          { lessonId: 'l1', position: 1, started: 9, completed: 8 },
          { lessonId: 'l2', position: 2, started: 7, completed: 5 },
        ],
      });
    if (/^\/api\/ai-assistant\/teacher\/courses\/[^/]+\/frequent-questions$/.test(path))
      return json(res, 200, {
        windowDays: 30,
        items: [{ lessonId: 'l1', question: '¿Qué es una clave primaria?', count: 6, students: 4 }],
      });
    if (path === '/api/catalog/director/submissions')
      return json(res, 200, {
        items: a.submissions.map(([courseId, id, submittedAt, kind]) => ({
          id,
          courseId,
          courseTitle: find(courseId).title,
          teacherName: 'Dra. Rosa Quispe',
          lessonsWithoutVideo: withoutVideo(find(courseId)),
          kind: kind ?? 'initial',
          hasDraftChanges: kind === 'change',
          status: 'pending',
          submittedAt,
        })),
      });
    m = /^\/api\/catalog\/director\/submissions\/([^/]+)\/diff$/.exec(path);
    if (m) {
      const sub = a.submissions.find((x) => x[1] === m[1]);
      const c = sub && find(sub[0]);
      if (!c?.liveCopy)
        return err(res, 404, 'NOT_FOUND', 'El envío no trae una versión en borrador');
      const fields = [];
      if (c.liveCopy.title !== c.title)
        fields.push({ field: 'title', before: c.liveCopy.title, after: c.title });
      if (c.liveCopy.priceCents !== c.priceCents)
        fields.push({ field: 'priceCents', before: c.liveCopy.priceCents, after: c.priceCents });
      const none = { added: [], removed: [], moved: [], renamed: [] };
      return json(res, 200, {
        hasChanges: true,
        fields,
        sections: none,
        lessons: {
          ...none,
          videoChanged: [{ lessonId: 'l1', title: 'Bienvenida', before: null, after: 'nuevo' }],
        },
      });
    }
    m = /^\/api\/catalog\/director\/courses\/([^/]+)$/.exec(path);
    if (m)
      return json(res, 200, {
        ...find(m[1]),
        teacher: ownerOf(find(m[1])),
        lessonsWithoutVideo: withoutVideo(find(m[1])),
      });
    m = /^\/api\/catalog\/director\/submissions\/([^/]+)\/(approve|reject)$/.exec(path);
    if (m) {
      const sub = a.submissions.find((x) => x[1] === m[1]);
      if (!sub) return err(res, 404, 'NOT_FOUND', 'La solicitud no existe');
      const c = find(sub[0]);
      if (sub[3] === 'change') {
        // Spec 017: aprobar publica el borrador; rechazar lo devuelve al docente con el motivo.
        if (m[2] === 'reject') {
          c.draft = { ...c.draft, status: 'editing', lastRejectionReason: body.reason };
        } else {
          c.draft = null;
          c.liveCopy = null;
        }
      } else if (m[2] === 'reject') {
        if (!body.reason || body.reason.length < 5)
          return err(res, 400, 'VALIDATION_ERROR', 'Los datos enviados no son válidos');
        c.status = 'rejected';
        c.rejectionReason = body.reason;
      } else c.status = body.as === 'coming_soon' ? 'coming_soon' : 'published';
      a.submissions = a.submissions.filter((x) => x[1] !== m[1]);
      return json(res, 200, summary(c));
    }
    if (path === '/api/catalog/categories' && req.method === 'POST') {
      if (CATS.some((c) => c.name.toLowerCase() === String(body.name).toLowerCase()))
        return err(res, 409, 'CONFLICT', 'Ya existe una categoría con ese nombre');
      const c = {
        id: `cat-${CATS.length}`,
        slug: String(body.name).toLowerCase().replace(/\s+/g, '-'),
        name: body.name,
        description: body.description ?? '',
      };
      CATS.push(c);
      return json(res, 201, c);
    }
    m = /^\/api\/catalog\/categories\/([^/]+)$/.exec(path);
    if (m && req.method === 'PUT') {
      const c = CATS.find((x) => x.id === m[1]);
      if (!c) return err(res, 404, 'NOT_FOUND', 'La categoría no existe');
      Object.assign(c, { name: body.name, description: body.description ?? '' });
      return json(res, 200, c);
    }
    if (path === '/api/purchase/admin/metrics')
      return json(res, 200, {
        enrollments: { total: 120, last7d: 14, paid: 90, free: 30 },
        payments: { paid: 90, pending: 2, rejected: 5 },
        revenueCents: 441000,
        activeCoupons: a.coupons.filter((c) => c.active).length,
      });
    // Spec 017 (US2): invitaciones y docentes
    const invView = (i) => {
      const { token: _t, ...rest } = i;
      const expired = i.status === 'pending' && new Date(i.expiresAt) <= new Date();
      return { ...rest, status: expired ? 'expired' : i.status };
    };
    // Spec 017 (US4): historial
    const DIRECTOR = { id: DIRECTOR_ID, name: 'Dirección EIS' };
    const logEvent = (type, target, metadata = {}) =>
      a.events.unshift({
        id: `ev-${a.events.length + 1}`,
        type,
        actor: DIRECTOR,
        target,
        metadata,
        createdAt: new Date().toISOString(),
      });
    if (path === '/api/auth/director/onboarding-events') {
      const t = url.searchParams.get('type');
      return json(res, 200, {
        items: a.events.filter((e) => !t || e.type === t),
        nextCursor: null,
      });
    }
    if (path === '/api/catalog/director/audit') {
      const act = url.searchParams.get('action');
      return json(res, 200, {
        items: a.audit.filter((e) => !act || e.action === act),
        nextCursor: null,
      });
    }
    // Spec 017 (US1): solicitudes pendientes y decisión
    const appView = ({ userEmail, ...x }) => {
      const u = state.users.get(userEmail);
      return { ...x, user: { id: u.id, name: u.name, email: u.email } };
    };
    if (path === '/api/auth/director/teacher-applications')
      return json(res, 200, {
        items: a.applications.filter((x) => x.status === 'pending').map(appView),
        nextCursor: null,
      });
    const am = /^\/api\/auth\/director\/teacher-applications\/([^/]+)\/(approve|reject)$/.exec(
      path,
    );
    if (am) {
      const app = a.applications.find((x) => x.id === am[1]);
      if (!app) return err(res, 404, 'NOT_FOUND', 'La solicitud no existe');
      if (app.status !== 'pending')
        return err(res, 409, 'APPLICATION_ALREADY_DECIDED', 'Esta solicitud ya fue resuelta');
      if (am[2] === 'reject') {
        const reason = String(body.reason ?? '').trim();
        if (reason.length < 10 || reason.length > 500)
          return err(res, 400, 'VALIDATION_ERROR', 'Los datos enviados no son válidos', {
            details: [
              { campo: 'reason', motivo: 'El motivo debe tener entre 10 y 500 caracteres' },
            ],
          });
        Object.assign(app, { status: 'rejected', rejectionReason: reason });
      } else {
        app.status = 'approved';
        state.users.get(app.userEmail).role = 'teacher';
      }
      app.decidedAt = new Date().toISOString();
      {
        const u = state.users.get(app.userEmail);
        logEvent(`teacher_application.${am[2] === 'reject' ? 'rejected' : 'approved'}`, {
          id: u.id,
          name: u.name,
          email: u.email,
        });
      }
      const { userEmail: _e, ...out } = app;
      return json(res, 200, out);
    }
    if (path === '/api/auth/director/teacher-invitations' && req.method === 'POST') {
      const email = String(body.email ?? '')
        .trim()
        .toLowerCase();
      const name = String(body.name ?? '').trim();
      const details = [];
      if (name.length < 2)
        details.push({ campo: 'name', motivo: 'El nombre debe tener entre 2 y 120 caracteres' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        details.push({ campo: 'email', motivo: 'Escribe un correo electrónico válido' });
      if (details.length)
        return err(res, 400, 'VALIDATION_ERROR', 'Los datos enviados no son válidos', { details });
      if (['teacher', 'director'].includes(state.users.get(email)?.role))
        return err(res, 409, 'ALREADY_TEACHER', 'Esa cuenta ya es docente o de la Dirección');
      if (a.invitations.some((i) => i.email === email && invView(i).status === 'pending'))
        return err(
          res,
          409,
          'INVITATION_PENDING',
          'Ya hay una invitación pendiente para ese correo',
        );
      const now = new Date();
      const inv = {
        id: `77777777-7777-4777-8777-${String(a.invitations.length).padStart(12, '0')}`,
        name,
        email,
        status: 'pending',
        token: `invitacion-${a.invitations.length}-${Math.random().toString(36).slice(2, 12)}`,
        expiresAt: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
        resendCount: 0,
        lastSentAt: now.toISOString(),
        acceptedAt: null,
        revokedAt: null,
        createdAt: now.toISOString(),
      };
      a.invitations.push(inv);
      logEvent('teacher_invitation.created', null, { email });
      return json(res, 201, invView(inv));
    }
    if (path === '/api/auth/director/teacher-invitations')
      return json(res, 200, {
        items: [...a.invitations].reverse().map(invView),
        nextCursor: null,
      });
    let im = /^\/api\/auth\/director\/teacher-invitations\/([^/]+)\/(resend|revoke)$/.exec(path);
    if (im) {
      const inv = a.invitations.find((i) => i.id === im[1]);
      if (!inv) return err(res, 404, 'NOT_FOUND', 'La invitación no existe');
      const st = invView(inv).status;
      if (im[2] === 'resend') {
        if (st !== 'pending' && st !== 'expired')
          return err(
            res,
            409,
            'INVITATION_NOT_RESENDABLE',
            'Solo se reenvían invitaciones pendientes o vencidas',
          );
        Object.assign(inv, {
          status: 'pending',
          token: `${inv.token}-r`,
          resendCount: inv.resendCount + 1,
          lastSentAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        });
      } else {
        if (st !== 'pending')
          return err(res, 409, 'INVITATION_NOT_PENDING', 'Solo se revocan invitaciones pendientes');
        Object.assign(inv, { status: 'revoked', revokedAt: new Date().toISOString() });
      }
      return json(res, 200, invView(inv));
    }
    const teacherList = () => [
      ...[...state.users.values()]
        .filter((u) => u.role === 'teacher')
        .map((u) => ({ id: u.id, name: u.name, email: u.email, since: u.createdAt })),
      ...a.extraTeachers,
    ];
    if (path === '/api/auth/director/teachers') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      return json(res, 200, {
        items: teacherList().filter(
          (t) => !q || t.name.toLowerCase().includes(q) || t.email.includes(q),
        ),
        nextCursor: null,
      });
    }
    im = /^\/api\/auth\/director\/teachers\/([^/]+)$/.exec(path);
    if (im && req.method === 'DELETE') {
      const t = teacherList().find((x) => x.id === im[1]);
      if (!t) return err(res, 409, 'NOT_A_TEACHER', 'La cuenta no es docente');
      if (t.id === TEACHER_ID) {
        const courses = a.managed
          .filter((c) => ['published', 'in_review', 'coming_soon'].includes(c.status))
          .map((c) => ({ id: c.id, title: c.title, status: c.status }));
        if (courses.length)
          return err(
            res,
            409,
            'TEACHER_HAS_ACTIVE_COURSES',
            'El docente tiene cursos activos: transfiérelos o retíralos antes de quitarle el rol',
            { details: { courses } },
          );
      }
      a.extraTeachers = a.extraTeachers.filter((x) => x.id !== t.id);
      logEvent('teacher_role.removed', { id: t.id, name: t.name, email: t.email });
      const u = [...state.users.values()].find((x) => x.id === t.id);
      if (u) u.role = 'student';
      return json(res, 200, {
        user: { id: t.id, name: t.name, email: t.email, role: 'student', emailVerified: true },
      });
    }
    if (path === '/api/auth/admin/metrics')
      return json(res, 200, {
        users: { total: 300, verified: 280, byRole: { student: 290, teacher: 8, director: 2 } },
        activeUsers: { last24h: 45, last7d: 130 },
        openSessions: 52,
      });
    if (path === '/api/progress/admin/top-courses')
      return json(res, 200, {
        windowDays: 30,
        items: [
          {
            courseId: 'c1',
            slug: 'curso-1',
            title: 'Introducción a SQL',
            learners: 40,
            enrolled: 55,
          },
        ],
      });
    if (path === '/api/ai-assistant/admin/frequent-questions')
      return json(res, 200, {
        windowDays: 30,
        items: [{ lessonId: 'l1', question: '¿Cómo uso JOIN?', count: 9, students: 6 }],
      });
    if (path === '/api/purchase/coupons' && req.method === 'GET')
      return json(res, 200, { items: a.coupons });
    if (path === '/api/purchase/coupons' && req.method === 'POST') {
      if (a.coupons.some((c) => c.code.toLowerCase() === String(body.code).toLowerCase()))
        return err(res, 409, 'CONFLICT', 'Ya existe un cupón con ese código');
      const c = {
        id: `cp-${a.coupons.length + 1}`,
        code: body.code,
        discountPct: body.discountPct,
        validFrom: new Date().toISOString(),
        validUntil: body.validUntil,
        maxUses: body.maxUses,
        usedCount: 0,
        active: true,
      };
      a.coupons.push(c);
      return json(res, 201, c);
    }
    m = /^\/api\/purchase\/coupons\/([^/]+)\/deactivate$/.exec(path);
    if (m) {
      const c = a.coupons.find((x) => x.id === m[1]);
      if (c) c.active = false;
      return json(res, 200, c);
    }
    m = /^\/api\/catalog\/reviews\/([^/]+)\/visibility$/.exec(path);
    if (m) {
      if (body.hidden && !body.reason) return err(res, 400, 'VALIDATION_ERROR', 'Indica el motivo');
      if (body.hidden) a.hiddenReviews.add(m[1]);
      else a.hiddenReviews.delete(m[1]);
      return json(res, 200, { id: m[1], hidden: !!body.hidden });
    }
    if (path === '/api/auth/security-events') {
      const all = Array.from({ length: 14 }, (_, i) => ({
        id: `ev-${i}`,
        type: i % 3 === 0 ? 'login_failed' : 'login_ok',
        userId: ANA_ID,
        ip: '203.0.113.7',
        createdAt: new Date(Date.UTC(2026, 10, 20, 12, 60 - i)).toISOString(),
        metadata: {},
      }));
      const filtered = q.get('type') ? all.filter((e) => e.type === q.get('type')) : all;
      const start = Number(q.get('cursor') ?? 0);
      const items = filtered.slice(start, start + Number(q.get('limit') ?? 10));
      return json(res, 200, {
        items,
        nextCursor: start + items.length < filtered.length ? String(start + items.length) : null,
      });
    }
    m = /^\/api\/auth\/users\/([^/]+)\/sessions$/.exec(path);
    if (m)
      return json(res, 200, {
        items: [
          {
            id: 's1',
            device: 'Chrome en Windows',
            ip: '203.0.113.7',
            country: 'PE',
            createdAt: '2026-11-20T10:00:00Z',
            endedAt: null,
            endReason: null,
            suspicious: false,
          },
        ],
      });
    m = /^\/api\/auth\/users\/([^/]+)\/role$/.exec(path);
    if (m) {
      a.roleChanges.push({ id: m[1], role: body.role });
      return json(res, 200, { id: m[1], role: body.role });
    }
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
        items = [...items].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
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
                  hidden: state.admin.hiddenReviews.has('r1'),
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

  // Spec 018: Libro de Reclamaciones (la hoja es pública; el registro, solo para la Dirección).
  if (path === '/api/purchase/complaints' && req.method === 'POST') {
    const b = await readBody(req);
    const c = b.consumer ?? {};
    const details = [];
    const need = (ok, campo, motivo) => ok || details.push({ campo, motivo });
    need(String(c.name ?? '').trim().length >= 3, 'consumer.name', 'Escribe tu nombre completo');
    need(
      c.docType !== 'DNI' || /^\d{8}$/.test(String(c.docNumber ?? '').trim()),
      'consumer.docNumber',
      'El número de documento no es válido para el tipo elegido',
    );
    need(String(c.address ?? '').trim().length >= 5, 'consumer.address', 'Escribe tu domicilio');
    need(
      /^\+?[\d\s-]{6,20}$/.test(String(c.phone ?? '').trim()),
      'consumer.phone',
      'Escribe un teléfono válido',
    );
    need(
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.email ?? '').trim()),
      'consumer.email',
      'Escribe un correo válido',
    );
    need(
      String(b.good?.description ?? '').trim().length >= 3,
      'good.description',
      'Indica el curso o servicio',
    );
    need(
      String(b.detail ?? '').trim().length >= 20,
      'detail',
      'Describe lo ocurrido (entre 20 y 3000 caracteres)',
    );
    need(
      String(b.request ?? '').trim().length >= 5,
      'request',
      'Indica tu pedido (entre 5 y 1000 caracteres)',
    );
    need(b.accepted === true, 'accepted', 'Confirma que los datos son correctos');
    if (details.length)
      return err(res, 400, 'VALIDATION_ERROR', 'Los datos enviados no son válidos', { details });
    state.complaints ??= [];
    const n = state.complaints.length + 1;
    const sheet = {
      id: `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, '0')}`,
      number: `${String(n).padStart(6, '0')}-2026`,
      kind: b.kind,
      consumer: {
        name: c.name.trim(),
        docType: c.docType,
        docNumber: c.docNumber.trim(),
        address: c.address.trim(),
        phone: c.phone.trim(),
        email: c.email.trim().toLowerCase(),
        isMinor: Boolean(c.isMinor),
        guardianName: c.guardianName ?? null,
        guardianDoc: c.guardianDoc ?? null,
      },
      good: b.good,
      detail: b.detail.trim(),
      request: b.request.trim(),
      filedAt: new Date().toISOString(),
      responseDueOn: '2027-01-01',
    };
    state.complaints.unshift(sheet);
    return json(res, 201, sheet);
  }
  if (path === '/api/purchase/director/complaints' && req.method === 'GET') {
    const sid = (req.headers.authorization ?? '').replace('Bearer tok-', '');
    const email = state.userSessions.find((x) => x.id === sid)?.email;
    if (!email) return err(res, 401, 'UNAUTHORIZED', 'Inicia sesión para continuar');
    if (state.users.get(email)?.role !== 'director')
      return err(res, 403, 'FORBIDDEN', 'No tienes permiso para esta acción');
    return json(res, 200, { items: state.complaints ?? [], nextCursor: null });
  }
  if (path.startsWith('/api/purchase/')) {
    if (!authedSid()) return;
    const rest = path.slice('/api/purchase'.length);
    const body = req.method === 'POST' ? await readBody(req) : {};
    if (rest === '/purchases/config' && req.method === 'GET')
      return json(res, 200, { gateway: 'fake', publicKey: null });
    if (rest === '/purchases/quote' && req.method === 'POST') {
      const c = COURSES.find((x) => x.slug === body.courseSlug);
      if (c && c.available === false)
        return err(res, 409, 'COURSE_NOT_AVAILABLE', 'Este curso aún no está disponible');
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
      if (c && c.available === false)
        return err(res, 409, 'COURSE_NOT_AVAILABLE', 'Este curso aún no está disponible');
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
      if (c && c.available === false)
        return err(res, 409, 'COURSE_NOT_AVAILABLE', 'Este curso aún no está disponible');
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
      // Spec 015 (FR-030): un curso en revisión solo lo reproduce la Dirección; para el resto «no disponible»
      const managed = state.admin.managed.find((x) => x.id === pm[1] && x.status !== 'published');
      if (managed) {
        if (roleOf() !== 'director' || managed.status !== 'in_review')
          return err(res, 404, 'NOT_FOUND', 'El curso no está disponible');
        state.playback.reviewCalls = (state.playback.reviewCalls ?? 0) + 1;
      }
      const c = managed ?? courseById(pm[1]);
      // Spec 015: la docente (dueña de los cursos de prueba) y la Dirección ven sin inscripción
      const reviewer = ['teacher', 'director'].includes(roleOf());
      if (!c || (!reviewer && !state.enrollments.some((e) => e.courseId === c.id)))
        return err(
          res,
          403,
          'NO_ACCESS',
          'No tienes acceso a este curso. Inscríbete o renueva tu acceso para ver las clases.',
        );
      const video = state.playback.video[pm[2]] ?? 'ready';
      if (video === 'none')
        return err(res, 409, 'VIDEO_NOT_AVAILABLE', 'Esta clase aún no tiene video');
      if (video === 'processing')
        return err(res, 409, 'VIDEO_PROCESSING', 'El video se está procesando');
      const n = ++state.playback.calls;
      const pos = state.positions.get(pm[2]) ?? 0;
      const completed = pos >= 0.9 * (lessonDurations[pm[2]] ?? 600);
      return json(res, 200, {
        lessonId: pm[2],
        kind: 'file',
        url: `/fake-video.mp4?firma=${n}`,
        embedUrl: null,
        captionsUrl: `/fake-captions.vtt?firma=${n}`,
        expiresAt: new Date(Date.now() + state.playback.ttlSeconds * 1000).toISOString(),
        resumePositionSeconds: completed ? 0 : pos,
        completed,
      });
    }
    // Spec 015 (FR-027): marcar vista una clase sin video
    const mark = /^\/progress\/courses\/([^/]+)\/lessons\/([^/]+)\/complete$/.exec(rest);
    if (mark && req.method === 'POST') {
      if (roleOf() !== 'student')
        return err(res, 403, 'FORBIDDEN', 'No tienes permiso para esta acción');
      if (!state.enrollments.some((e) => e.courseId === mark[1]))
        return err(
          res,
          403,
          'NO_ACCESS',
          'No tienes acceso a este curso. Inscríbete o renueva tu acceso para ver las clases.',
        );
      if ((state.playback.video[mark[2]] ?? 'ready') !== 'none')
        return err(res, 409, 'LESSON_HAS_VIDEO', 'Esta clase tiene video: se completa al verla');
      state.positions.set(mark[2], lessonDurations[mark[2]] ?? 600);
      state.manualCompletions = [...(state.manualCompletions ?? []), mark[2]];
      return void res.writeHead(204).end();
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
    // Spec 017 (US1): postular para enseñar
    if (rest === '/teacher-applications/me' || rest === '/teacher-applications') {
      const sid = (req.headers.authorization ?? '').replace('Bearer tok-', '');
      const email = state.userSessions.find((x) => x.id === sid)?.email;
      if (!email || !state.sessions.has(sid))
        return err(res, 401, 'UNAUTHORIZED', 'Debes iniciar sesión');
      const mine = state.admin.applications.filter((x) => x.userEmail === email).at(-1) ?? null;
      const canApplyAt =
        mine?.status === 'rejected'
          ? new Date(new Date(mine.decidedAt).getTime() + 30 * 86_400_000).toISOString()
          : null;
      const view = (x) => {
        if (!x) return null;
        const { userEmail: _e, ...o } = x;
        return o;
      };
      if (req.method === 'GET') return json(res, 200, { application: view(mine), canApplyAt });
      if (state.users.get(email).role !== 'student')
        return err(res, 403, 'ALREADY_TEACHER', 'Tu cuenta ya es docente o de la Dirección');
      if (mine?.status === 'pending')
        return err(
          res,
          409,
          'APPLICATION_PENDING',
          'Ya tienes una solicitud pendiente de revisión',
        );
      if (canApplyAt)
        return err(
          res,
          409,
          'REAPPLY_TOO_SOON',
          'Podrás volver a postular 30 días después del rechazo',
          {
            details: { canApplyAt },
          },
        );
      const details = [];
      const lim = [
        ['specialty', 3, 120, 'La especialidad debe tener entre 3 y 120 caracteres'],
        ['bio', 50, 2000, 'La presentación debe tener entre 50 y 2 000 caracteres'],
        [
          'proposedTitle',
          5,
          120,
          'El título del curso propuesto debe tener entre 5 y 120 caracteres',
        ],
        [
          'proposedSummary',
          20,
          1000,
          'El resumen del curso propuesto debe tener entre 20 y 1 000 caracteres',
        ],
      ];
      for (const [k, min, max, motivo] of lim) {
        const n = String(body[k] ?? '').trim().length;
        if (n < min || n > max) details.push({ campo: k, motivo });
      }
      if (!/^https:\/\/[^\s.]+\.[^\s]+$/.test(String(body.profileUrl ?? '')))
        details.push({
          campo: 'profileUrl',
          motivo: 'El enlace debe empezar con https:// y tener como máximo 300 caracteres',
        });
      if (details.length)
        return err(res, 400, 'VALIDATION_ERROR', 'Los datos enviados no son válidos', { details });
      const app = {
        id: `99999999-9999-4999-8999-${String(state.admin.applications.length).padStart(12, '0')}`,
        status: 'pending',
        specialty: body.specialty,
        bio: body.bio,
        profileUrl: body.profileUrl,
        proposedTitle: body.proposedTitle,
        proposedSummary: body.proposedSummary,
        rejectionReason: null,
        decidedAt: null,
        createdAt: new Date().toISOString(),
        userEmail: email,
      };
      state.admin.applications.push(app);
      return json(res, 201, view(app));
    }
    // Spec 017 (US2): enlace público de invitación
    const pm = /^\/invitations\/([^/]+)(\/accept)?$/.exec(rest);
    if (pm) {
      const inv = state.admin.invitations.find((i) => i.token === pm[1]);
      if (!inv) return err(res, 404, 'INVITATION_INVALID', 'El enlace de invitación no es válido');
      if (inv.status === 'accepted')
        return err(res, 410, 'INVITATION_USED', 'Esta invitación ya fue usada');
      if (inv.status === 'revoked')
        return err(res, 410, 'INVITATION_REVOKED', 'La Dirección revocó esta invitación');
      if (new Date(inv.expiresAt) <= new Date())
        return err(res, 410, 'INVITATION_EXPIRED', 'La invitación venció');
      const existing = state.users.get(inv.email);
      if (!pm[2])
        return json(res, 200, {
          status: 'pending',
          name: inv.name,
          emailMasked: `${inv.email[0]}•••@${inv.email.split('@')[1]}`,
          hasAccount: Boolean(existing),
          expiresAt: inv.expiresAt,
        });
      if (existing)
        return err(res, 401, 'LOGIN_REQUIRED', 'Ese correo ya tiene una cuenta: inicia sesión.');
      if (typeof body.password !== 'string' || body.password.length < 10)
        return err(res, 400, 'WEAK_PASSWORD', 'La contraseña debe tener entre 10 y 128 caracteres');
      const u = {
        id: '88888888-8888-4888-8888-888888888888',
        name: body.name ?? inv.name,
        email: inv.email,
        role: 'teacher',
        emailVerified: true,
        createdAt: new Date().toISOString(),
        password: body.password,
      };
      state.users.set(u.email, u);
      Object.assign(inv, { status: 'accepted', acceptedAt: new Date().toISOString() });
      const sid = `sess-${Math.random().toString(36).slice(2)}`;
      state.userSessions.push({
        id: sid,
        email: u.email,
        device: 'Navegador web',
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
          evictedSessions: [],
        },
        { 'Set-Cookie': `refresh_token=${sid}; Path=/api/auth; HttpOnly; SameSite=Strict` },
      );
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

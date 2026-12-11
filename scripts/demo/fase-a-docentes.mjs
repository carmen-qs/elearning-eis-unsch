/* global process, console, fetch, setTimeout, URLSearchParams, URL */
// Spec 017 (US6, T080–T081): datos demo de la fase A, SOLO en la pila local.
//
// - Incorpora a 3 docentes con el flujo real (invitación de la Dirección → correo en Mailpit → aceptación).
// - Transfiere: «Bases de datos relacionales con SQL» → docente 1, «Redes de computadoras: TCP/IP en la práctica»
//   → docente 2 y «Fundamentos de programación con Python» → docente 3 (videos, subtítulos, alumnos y ventas se
//   quedan con el curso).
// - Retira del catálogo, con motivo, los demás cursos de la docente anterior.
// - Borra en Postgres local los certificados de prueba emitidos con el nombre de la docente anterior (FR-032).
//
// Es idempotente: una segunda ejecución no cambia nada. Nada de nombres reales ni contraseñas en el repositorio;
// todo llega por variables de entorno (ninguna se imprime):
//   DEMO_TEACHER_{1,2,3}_NAME, DEMO_TEACHER_{1,2,3}_EMAIL, DEMO_TEACHER_PASSWORD, DEMO_OLD_TEACHER_NAME
//   SEED_DIRECTOR_EMAIL, SEED_DIRECTOR_PASSWORD (si faltan, se leen de .env sin ejecutarlo)
//   GATEWAY (por defecto http://localhost:8080/api), MAILPIT (por defecto http://localhost:8025)
//
// Uso: node --env-file=<archivo local> scripts/demo/fase-a-docentes.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const GW = process.env.GATEWAY ?? 'http://localhost:8080/api';
const MAILPIT = process.env.MAILPIT ?? 'http://localhost:8025';
const ROOT = new URL('../../', import.meta.url).pathname;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

for (const url of [GW, MAILPIT]) {
  if (!LOCAL_HOSTS.has(new URL(url).hostname)) {
    console.error(`Este script solo corre contra la pila local; se recibió ${url}`);
    process.exit(1);
  }
}

const dotenv = existsSync(`${ROOT}.env`)
  ? Object.fromEntries(
      readFileSync(`${ROOT}.env`, 'utf8')
        .split('\n')
        .filter((l) => /^[A-Z_0-9]+=/.test(l))
        .map((l) => [
          l.slice(0, l.indexOf('=')),
          l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, ''),
        ]),
    )
  : {};
const env = (k) => process.env[k] || dotenv[k] || '';

const COURSES = [
  'Bases de datos relacionales con SQL',
  'Redes de computadoras: TCP/IP en la práctica',
  'Fundamentos de programación con Python',
];
const RETIRE_REASON =
  'Curso retirado del catálogo de demostración (fase A): solo se publican los cursos de los docentes incorporados.';
const RETIRABLE = new Set(['published', 'coming_soon', 'in_review']);

const required = [
  'SEED_DIRECTOR_EMAIL',
  'SEED_DIRECTOR_PASSWORD',
  'DEMO_TEACHER_PASSWORD',
  'DEMO_OLD_TEACHER_NAME',
  ...[1, 2, 3].flatMap((n) => [`DEMO_TEACHER_${n}_NAME`, `DEMO_TEACHER_${n}_EMAIL`]),
];
const missing = required.filter((k) => !env(k));
if (missing.length) {
  console.error(`Faltan variables de entorno: ${missing.join(', ')}`);
  process.exit(1);
}

const TEACHERS = [1, 2, 3].map((n, i) => ({
  name: env(`DEMO_TEACHER_${n}_NAME`),
  email: env(`DEMO_TEACHER_${n}_EMAIL`).toLowerCase(),
  course: COURSES[i],
}));
const PASSWORD = env('DEMO_TEACHER_PASSWORD');
const OLD_TEACHER = env('DEMO_OLD_TEACHER_NAME');

const changes = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${GW}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json };
}
function must(r, ok, what) {
  if (!ok.includes(r.status)) {
    // Solo el código y el mensaje del error: nunca cuerpos que puedan traer tokens.
    const code = r.json?.error?.code ?? r.json?.code ?? '';
    throw new Error(`${what}: HTTP ${r.status} ${code}`.trim());
  }
  return r.json;
}
const itemsOf = (j) => (Array.isArray(j) ? j : (j?.items ?? []));

async function login(email, password) {
  return api('POST', '/auth/login', { body: { email, password } });
}

/** Token de invitación del correo más reciente para `email` posterior a `since`: Mailpit o, si no, el stream. */
async function invitationToken(email, since) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const token = (await fromMailpit(email, since)) ?? fromStream(email, since);
    if (token) return token;
    await sleep(500);
  }
  throw new Error(`No llegó el correo de invitación para ${email}`);
}
async function fromMailpit(email, since) {
  try {
    const q = encodeURIComponent(`to:"${email}"`);
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${q}&limit=10`)).json();
    for (const m of list.messages ?? []) {
      if (new Date(m.Created).getTime() < since) continue;
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
      const hit = `${msg.Text ?? ''} ${msg.HTML ?? ''}`.match(/\/invitacion\/([A-Za-z0-9_-]{16,})/);
      if (hit) return hit[1];
    }
  } catch {
    // Mailpit no disponible: se intenta con el stream de correos.
  }
  return null;
}
function fromStream(email, since) {
  let out;
  try {
    out = execFileSync(
      'docker',
      [
        'exec',
        'eis-unsch-redis-1',
        'redis-cli',
        'XREVRANGE',
        'notifications:email',
        '+',
        `${since}`,
        'COUNT',
        '200',
      ],
      { encoding: 'utf8' },
    );
  } catch {
    return null;
  }
  const lines = out.split('\n');
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    if (/^\d+-\d+$/.test(lines[i])) {
      if (cur?.type === 'teacher_invitation' && cur.to?.toLowerCase() === email) break;
      cur = {};
    } else if (cur && ['type', 'to', 'link'].includes(lines[i]) && lines[i + 1] !== undefined) {
      cur[lines[i]] = lines[i + 1];
      i++;
    }
  }
  if (cur?.type !== 'teacher_invitation' || cur.to?.toLowerCase() !== email) return null;
  return cur.link?.match(/\/invitacion\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
}

async function ensureTeacher(director, t) {
  const r = await login(t.email, PASSWORD);
  if (r.status === 200 && r.json.user?.role === 'teacher') return r.json.user.id;
  const existingToken = r.status === 200 ? r.json.accessToken : null;

  const since = Date.now() - 1000;
  const inv = await api('POST', '/auth/director/teacher-invitations', {
    token: director,
    body: { name: t.name, email: t.email },
  });
  if (inv.status === 409 && (inv.json?.error?.code ?? inv.json?.code) === 'INVITATION_PENDING') {
    const pending = itemsOf(
      must(
        await api('GET', '/auth/director/teacher-invitations', { token: director }),
        [200],
        'invitaciones',
      ),
    ).find((i) => i.email.toLowerCase() === t.email && i.status === 'pending');
    if (!pending) throw new Error(`Invitación pendiente de ${t.email} no encontrada`);
    must(
      await api('POST', `/auth/director/teacher-invitations/${pending.id}/resend`, {
        token: director,
      }),
      [200, 201, 202, 204],
      `reenviar invitación a ${t.email}`,
    );
  } else {
    must(inv, [201], `invitar a ${t.email}`);
  }
  const token = await invitationToken(t.email, since);

  const acc = existingToken
    ? await api('POST', `/auth/invitations/${token}/accept`, { token: existingToken, body: {} })
    : await api('POST', `/auth/invitations/${token}/accept`, {
        body: { name: t.name, password: PASSWORD },
      });
  must(acc, [200, 201], `aceptar la invitación de ${t.email}`);
  const again = must(await login(t.email, PASSWORD), [200], `ingresar como ${t.email}`);
  if (again.user?.role !== 'teacher') throw new Error(`${t.email} no quedó como docente`);
  changes.push(`docente incorporado: ${t.email}`);
  return again.user.id;
}

async function allCourses(director) {
  const out = [];
  let cursor = null;
  do {
    const qs = new URLSearchParams({ limit: '50', ...(cursor ? { cursor } : {}) });
    const page = must(
      await api('GET', `/catalog/director/courses?${qs}`, { token: director }),
      [200],
      'listar cursos',
    );
    out.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

function deleteOldCertificates() {
  // Solo la base local (el contenedor de la pila de desarrollo) y acotado por el nombre de la docente anterior.
  const lit = `'${OLD_TEACHER.replaceAll("'", "''")}'`;
  const sql = [
    'BEGIN;',
    `DELETE FROM certificate.certificate_pdfs WHERE code IN (SELECT code FROM certificate.certificates WHERE teacher_name = ${lit});`,
    `DELETE FROM certificate.certificates WHERE teacher_name = ${lit};`,
    'COMMIT;',
  ].join(' ');
  const out = execFileSync(
    'docker',
    [
      'exec',
      '-i',
      'eis-unsch-postgres-1',
      'sh',
      '-c',
      'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -At',
    ],
    { input: sql, encoding: 'utf8' },
  );
  const deleted = [...out.matchAll(/^DELETE (\d+)$/gm)].map((m) => Number(m[1]));
  const certs = deleted[1] ?? 0;
  if (certs > 0)
    changes.push(`certificados de prueba borrados: ${certs} (PDF: ${deleted[0] ?? 0})`);
}

async function main() {
  const director = must(
    await login(env('SEED_DIRECTOR_EMAIL'), env('SEED_DIRECTOR_PASSWORD')),
    [200],
    'ingreso de la Dirección',
  ).accessToken;

  for (const t of TEACHERS) t.id = await ensureTeacher(director, t);

  let courses = await allCourses(director);
  for (const t of TEACHERS) {
    const c = courses.find((x) => x.title === t.course);
    if (!c) throw new Error(`No existe el curso «${t.course}»`);
    if (c.teacher.id === t.id) continue;
    must(
      await api('POST', `/catalog/director/courses/${c.id}/transfer`, {
        token: director,
        body: { teacherId: t.id },
      }),
      [200],
      `transferir «${t.course}»`,
    );
    changes.push(`transferido: «${t.course}» → ${t.email}`);
  }

  courses = await allCourses(director);
  for (const c of courses) {
    if (c.teacher.name !== OLD_TEACHER || !RETIRABLE.has(c.status)) continue;
    must(
      await api('POST', `/catalog/director/courses/${c.id}/status`, {
        token: director,
        body: { action: 'retire', reason: RETIRE_REASON },
      }),
      [200],
      `retirar «${c.title}»`,
    );
    changes.push(`retirado: «${c.title}»`);
  }

  deleteOldCertificates();

  console.log(
    changes.length
      ? changes.map((c) => `- ${c}`).join('\n')
      : 'Sin cambios: la fase A ya estaba aplicada.',
  );
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

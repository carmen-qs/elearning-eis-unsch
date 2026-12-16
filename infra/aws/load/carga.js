// Escenario k6 (spec 016, versión ligera): alta concurrencia contra el entorno de AWS.
// Mezcla: catálogo y detalle de curso, inicio de sesión y latidos de progreso cada 15 s.
// Datos, costo y orden de ejecución: README.md de esta carpeta.
//
//   k6 run -e BASE_URL=http://localhost:8080 -e LOAD_PASSWORD=... -e COURSE_ID=... -e LESSON_ID=... infra/aws/load/carga.js
//
// Fuera de localhost exige -e CONFIRMO_PRODUCCION=si, para no lanzar carga contra el sitio real por error.
import http from 'k6/http';
import { check, fail, sleep } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const VUS = Number(__ENV.VUS || 1000);
const SUBIDA = __ENV.SUBIDA || '4m';
const SOSTENIDO = __ENV.SOSTENIDO || '5m';
const BAJADA = __ENV.BAJADA || '1m';
const LOGINS_POR_SEGUNDO = Number(__ENV.LOGINS_POR_SEGUNDO || 2);
const CUENTAS_LOGIN = Number(__ENV.CUENTAS_LOGIN || 200);
const LATIDO_S = Number(__ENV.LATIDO_S || 15);
const { COURSE_ID, LESSON_ID, LOAD_PASSWORD } = __ENV;

const ES_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE_URL);
if (!ES_LOCAL && __ENV.CONFIRMO_PRODUCCION !== 'si') {
  throw new Error(`${BASE_URL} no es local: falta -e CONFIRMO_PRODUCCION=si`);
}
if (!COURSE_ID || !LESSON_ID || !LOAD_PASSWORD) {
  throw new Error('Define COURSE_ID, LESSON_ID y LOAD_PASSWORD');
}

// 65 % mira una clase y 35 % recorre el catálogo.
const ALUMNOS = Math.max(1, Math.round(VUS * 0.65));
const VISITANTES = Math.max(1, VUS - ALUMNOS);
const etapas = (objetivo) => [
  { duration: SUBIDA, target: objetivo },
  { duration: SOSTENIDO, target: objetivo },
  { duration: BAJADA, target: 0 },
];

export const options = {
  scenarios: {
    catalogo: {
      executor: 'ramping-vus',
      exec: 'catalogo',
      startVUs: 0,
      stages: etapas(VISITANTES),
    },
    clase: { executor: 'ramping-vus', exec: 'clase', startVUs: 0, stages: etapas(ALUMNOS) },
    login: {
      executor: 'constant-arrival-rate',
      exec: 'login',
      rate: LOGINS_POR_SEGUNDO,
      timeUnit: '1s',
      startTime: SUBIDA,
      duration: SOSTENIDO,
      preAllocatedVUs: 10,
      maxVUs: 50,
    },
  },
  thresholds: {
    'http_req_duration{tipo:lectura}': ['p(95)<300'],
    'http_req_duration{tipo:latido}': ['p(95)<500'],
    'http_req_duration{tipo:login}': ['p(95)<1000'],
    // Por encima del 5 % se detiene sola: el entorno ya no aguanta y seguir no aporta.
    http_req_failed: [
      'rate<0.01',
      { threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '60s' },
    ],
    checks: ['rate>0.99'],
  },
};

const json = (token) => ({
  'Content-Type': 'application/json',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

function iniciarSesion(n) {
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email: `load${n}@load.test`, password: LOAD_PASSWORD }),
    { headers: json(), tags: { tipo: 'login', name: 'POST /login' } },
  );
  const ok = check(res, { 'login 200': (r) => r.status === 200 });
  return ok ? res.json('accessToken') : null;
}

function latido(token, posicion) {
  return http.post(
    `${BASE_URL}/api/progress/progress/heartbeat`,
    JSON.stringify({ courseId: COURSE_ID, lessonId: LESSON_ID, positionSeconds: posicion }),
    { headers: json(token), tags: { tipo: 'latido', name: 'POST /heartbeat' } },
  );
}

// Comprueba los datos con una sola cuenta antes de empezar: miles de logins con una clave mala
// activarían el bloqueo por IP y dejarían fuera a quien use la misma red.
export function setup() {
  const res = http.get(`${BASE_URL}/api/catalog/courses?pageSize=50`, {
    tags: { tipo: 'preparacion' },
  });
  const slugs = res.status === 200 ? (res.json('items') || []).map((c) => c.slug) : [];
  if (slugs.length === 0) fail(`Sin cursos publicados (estado ${res.status})`);
  const token = iniciarSesion(0);
  if (!token)
    fail('La cuenta load0@load.test no inicia sesión: revisa las cuentas y LOAD_PASSWORD');
  const r = latido(token, 0);
  if (r.status !== 204) fail(`El latido respondió ${r.status}: revisa la inscripción y los IDs`);
  return { slugs };
}

export function catalogo({ slugs }) {
  const lectura = (ruta, name) => {
    const res = http.get(`${BASE_URL}/api/catalog${ruta}`, { tags: { tipo: 'lectura', name } });
    check(res, { 'lectura 200': (r) => r.status === 200 });
    sleep(5 + Math.random() * 10);
  };
  lectura('/courses', 'GET /courses');
  lectura(`/courses/${slugs[Math.floor(Math.random() * slugs.length)]}`, 'GET /courses/{slug}');
}

// Estado propio de cada alumno virtual. El token dura 15 min: se renueva a los 13.
let token = null;
let emitido = 0;
let posicion = 0;

export function clase() {
  if (!token || Date.now() - emitido > 13 * 60_000) {
    // __VU es único en toda la prueba, pero no empieza en 1 en cada escenario.
    token = iniciarSesion(__VU % ALUMNOS);
    emitido = Date.now();
    if (!token) {
      sleep(LATIDO_S);
      return;
    }
  }
  const res = latido(token, posicion);
  check(res, { 'latido 204': (r) => r.status === 204 });
  if (res.status === 401) token = null;
  // No pasa de 300 s para no completar la clase ni emitir certificados.
  posicion = (posicion + LATIDO_S) % 300;
  sleep(LATIDO_S * (0.9 + Math.random() * 0.2));
}

// Cuentas aparte: compartirlas cerraría las sesiones de los alumnos (máximo 2 por cuenta).
export function login() {
  iniciarSesion(ALUMNOS + Math.floor(Math.random() * CUENTAS_LOGIN));
}

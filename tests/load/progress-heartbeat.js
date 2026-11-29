// Escenario k6: latidos de progreso (SC-001 de la spec 004). Cada estudiante virtual envía su posición
// cada 15 s; se miden los latidos (solo Redis) y se exige p95 < 100 ms sin errores.
//
// Preparación (solo pruebas): auth con `seed-load-users.mjs`, catálogo con `seed-load-courses.mjs`, un
// INTERNAL_API_TOKEN compartido, y las inscripciones publicadas en `purchase:events` (o `enrollment.created`
// emitido por el servicio de compra) para el curso de PREPARACIÓN. Definir COURSE_ID y LESSON_ID de un curso
// publicado con temario y video asignado, y las cuentas inscritas.
// Ejecución:
//   k6 run -e BASE_URL=http://localhost:8080/api/progress -e COURSE_ID=... -e LESSON_ID=... tests/load/progress-heartbeat.js
// Variables: BASE_URL, AUTH_URL, COURSE_ID, LESSON_ID, USERS (3000), DURATION (120s), LOAD_PASSWORD.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080/api/progress';
const AUTH_URL = __ENV.AUTH_URL || BASE_URL.replace(/\/api\/progress$/, '/api/auth');
const COURSE_ID = __ENV.COURSE_ID;
const LESSON_ID = __ENV.LESSON_ID;
const USERS = Number(__ENV.USERS || 3000);
const DURATION = __ENV.DURATION || '120s';
const PASSWORD = __ENV.LOAD_PASSWORD || 'clave-de-carga-1';

const serverErrors = new Counter('server_errors_5xx');

export const options = {
  scenarios: {
    viewers: {
      executor: 'constant-vus',
      vus: USERS,
      duration: DURATION,
    },
  },
  thresholds: {
    'http_req_duration{name:heartbeat}': ['p(95)<100'],
    http_req_failed: ['rate<0.01'],
    server_errors_5xx: ['count==0'],
  },
};

export function setup() {
  if (!COURSE_ID || !LESSON_ID) throw new Error('Define COURSE_ID y LESSON_ID');
  const tokens = [];
  for (let i = 0; i < USERS; i++) {
    const r = http.post(
      `${AUTH_URL}/login`,
      JSON.stringify({ email: `load${i}@load.test`, password: PASSWORD }),
      { headers: { 'Content-Type': 'application/json' } },
    );
    if (r.status === 200) tokens.push(r.json('accessToken'));
  }
  return { tokens };
}

export default function (data) {
  const token = data.tokens[(__VU - 1) % data.tokens.length];
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const position = (__ITER * 15) % 540;
  const res = http.post(
    `${BASE_URL}/progress/heartbeat`,
    JSON.stringify({ courseId: COURSE_ID, lessonId: LESSON_ID, positionSeconds: position }),
    { headers, tags: { name: 'heartbeat' } },
  );
  if (res.status >= 500) serverErrors.add(1);
  check(res, { 'latido 204': (r) => r.status === 204 });
  sleep(15);
}

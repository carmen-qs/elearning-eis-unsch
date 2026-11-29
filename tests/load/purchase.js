// Escenario k6: compra de cursos (SC-001, SC-005) con la pasarela falsa.
//   SC-001: un mismo intento enviado varias veces cobra una sola vez (`double_charge` debe ser 0).
//   SC-005: el 95 % de las compras y consultas responde en menos de 1 s (sin contar la pasarela real).
//
// Preparación (solo entornos de prueba; el servicio con PAYMENT_GATEWAY=fake y PURCHASE_RATE_LIMIT alto):
//   DIRECT_URL=postgresql://... node services/auth/scripts/seed-load-users.mjs 500
//   ALLOW_LOAD_SEED=true DIRECT_URL=postgresql://... node services/catalog/scripts/seed-load-courses.mjs 500
//   redis-cli INCR courses:list:ver
// Ejecución:
//   k6 run -e BASE_URL=http://localhost:8080/api/purchase tests/load/purchase.js
// Variables: BASE_URL, AUTH_URL (por defecto BASE_URL con /api/auth), USERS (500), RATE (compras por
//   segundo, 100), DURATION (60s), LOAD_PASSWORD.
import http from 'k6/http';
import { check } from 'k6';
import { Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080/api/purchase';
const AUTH_URL = __ENV.AUTH_URL || BASE_URL.replace(/\/api\/purchase$/, '/api/auth');
const USERS = Number(__ENV.USERS || 500);
const RATE = Number(__ENV.RATE || 100);
const DURATION = __ENV.DURATION || '60s';
const PASSWORD = __ENV.LOAD_PASSWORD || 'clave-de-carga-1';

const doubleCharge = new Counter('double_charge');
const replayOk = new Rate('replay_ok');
const serverErrors = new Counter('server_errors_5xx');

export const options = {
  scenarios: {
    purchases: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 100,
      maxVUs: 1000,
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<1000'],
    double_charge: ['count==0'],
    replay_ok: ['rate>0.99'],
    server_errors_5xx: ['count==0'],
  },
};

const json = { headers: { 'Content-Type': 'application/json' } };

// Un token por cuenta, creado una sola vez antes de la carga.
export function setup() {
  const tokens = [];
  for (let i = 0; i < USERS; i++) {
    const r = http.post(
      `${AUTH_URL}/login`,
      JSON.stringify({ email: `load${i}@load.test`, password: PASSWORD }),
      json,
    );
    if (r.status === 200) tokens.push(r.json('accessToken'));
  }
  if (tokens.length === 0) throw new Error('No se pudo iniciar sesión: ¿sembraste las cuentas?');
  return { tokens };
}

let n = 0;
export default function (data) {
  const token = data.tokens[(__VU * 7919 + n) % data.tokens.length];
  // Cursos de pago sembrados: carga-<i> con i % 10 >= 3 (i = 3..9 de cada decena).
  const i = Math.floor(n++ / 7) * 10 + 3 + (n % 7);
  const course = `carga-${(i + __VU * 10) % 500}`;
  const key = `k6-${__VU}-${__ITER}-${Date.now()}`;
  const headers = { ...json.headers, Authorization: `Bearer ${token}`, 'Idempotency-Key': key };
  const body = JSON.stringify({
    courseSlug: course,
    paymentToken: 'tok_ok',
    email: 'carga@load.test',
  });

  const first = http.post(`${BASE_URL}/purchases`, body, { headers });
  if (first.status >= 500) serverErrors.add(1);
  check(first, { 'compra 201, o ya inscrito/limitado': (r) => [201, 409, 429].includes(r.status) });

  if (first.status === 201) {
    // Repetir el mismo intento: debe devolver el original sin cobrar otra vez.
    const again = http.post(`${BASE_URL}/purchases`, body, { headers });
    const ok = again.status === 200 && again.headers['Idempotent-Replayed'] === 'true';
    replayOk.add(ok);
    if (again.status === 201) doubleCharge.add(1);
  }
  http.get(`${BASE_URL}/purchases/me`, { headers });
}

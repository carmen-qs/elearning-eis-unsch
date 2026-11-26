// Escenario k6: 5 000 inicios de sesión por minuto (SC-002 y SC-003).
//   SC-002: el 95 % de los inicios de sesión tarda menos de 1 s con carga normal.
//   SC-003: con 5 000 usuarios en un minuto, el 95 % tarda menos de 3 s y < 1 % falla.
//
// Preparación: cuentas sembradas con services/auth/scripts/seed-load-users.mjs (load0..loadN).
// Ejecución:   k6 run -e BASE_URL=http://localhost:8080/api/auth tests/load/auth-login.js
// Variables:   BASE_URL, USERS (cuentas sembradas, 5000), RATE (inicios por minuto, 5000),
//              DURATION (1m), NORMAL_RATE (inicios por minuto de la fase "normal", 600)
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080/api/auth';
const USERS = Number(__ENV.USERS || 5000);
const RATE = Number(__ENV.RATE || 5000);
const NORMAL_RATE = Number(__ENV.NORMAL_RATE || 600);
const DURATION = __ENV.DURATION || '1m';
const PASSWORD = __ENV.LOAD_PASSWORD || 'clave-de-carga-1';

const busy = new Counter('login_busy_503');
const locked = new Counter('login_locked_429');

export const options = {
  scenarios: {
    // Carga normal: mide SC-002 (p95 < 1 s).
    normal: {
      executor: 'constant-arrival-rate',
      rate: NORMAL_RATE,
      timeUnit: '1m',
      duration: DURATION,
      preAllocatedVUs: 50,
      maxVUs: 500,
      exec: 'login',
      tags: { phase: 'normal' },
    },
    // Pico de inscripción: 5 000 por minuto, mide SC-003 (p95 < 3 s, < 1 % de error).
    peak: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1m',
      duration: DURATION,
      startTime: DURATION, // después de la fase normal
      preAllocatedVUs: 200,
      maxVUs: 2000,
      exec: 'login',
      tags: { phase: 'peak' },
    },
  },
  thresholds: {
    'http_req_duration{phase:normal}': ['p(95)<1000'], // SC-002
    'http_req_duration{phase:peak}': ['p(95)<3000'], // SC-003
    'http_req_failed{phase:peak}': ['rate<0.01'], // SC-003: < 1 % de errores del sistema
    'http_req_failed{phase:normal}': ['rate<0.01'],
  },
};

let n = 0;
export function login() {
  // Cada iteración usa una cuenta distinta; con más de USERS inicios se reutilizan (el límite de 2
  // sesiones por cuenta las rota, lo que también ejercita la expulsión).
  const i = (__VU * 100003 + n++) % USERS;
  const res = http.post(
    `${BASE_URL}/login`,
    JSON.stringify({ email: `load${i}@load.test`, password: PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  if (res.status === 503) busy.add(1);
  if (res.status === 429) locked.add(1);
  check(res, {
    'login 200': (r) => r.status === 200,
    'trae accessToken': (r) => r.status !== 200 || !!r.json('accessToken'),
  });
}

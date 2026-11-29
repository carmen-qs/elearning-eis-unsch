// Escenario k6: lectura pública del catálogo (SC-001, SC-002, SC-003) y tasa de aciertos de caché.
//   SC-001: el 95 % de las lecturas tarda menos de 1 s con carga normal.
//   SC-002: con 5 000 visitantes a la vez, el 95 % tarda menos de 2 s y menos del 1 % falla.
//   SC-003: durante ese pico, iniciar sesión sigue funcionando (sonda `auth_probe`, p95 < 1 s).
//   Caché:  más del 95 % de las respuestas llevan `X-Cache: HIT` tras el calentamiento.
//
// Preparación (solo entornos de prueba):
//   ALLOW_LOAD_SEED=true DIRECT_URL=postgresql://... node services/catalog/scripts/seed-load-courses.mjs 500
//   DIRECT_URL=postgresql://... node services/auth/scripts/seed-load-users.mjs 50   (para `auth_probe`)
// Ejecución:
//   k6 run -e BASE_URL=http://localhost:8080/api/catalog tests/load/catalog-read.js
// Variables: BASE_URL, AUTH_URL (por defecto BASE_URL con /api/auth), PEAK_VUS (5000), HOLD (60s),
//   NORMAL_RATE (peticiones por segundo de la fase normal, 300), NORMAL_DURATION (60s),
//   WARMUP_DURATION (20s), AUTH_RATE (inicios de sesión por segundo en el pico, 2), LOAD_PASSWORD.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080/api/catalog';
const AUTH_URL = __ENV.AUTH_URL || BASE_URL.replace(/\/api\/catalog$/, '/api/auth');
const PEAK_VUS = Number(__ENV.PEAK_VUS || 5000);
const HOLD = __ENV.HOLD || '60s';
const NORMAL_RATE = Number(__ENV.NORMAL_RATE || 300);
const NORMAL_DURATION = __ENV.NORMAL_DURATION || '60s';
const WARMUP_DURATION = __ENV.WARMUP_DURATION || '20s';
const AUTH_RATE = Number(__ENV.AUTH_RATE || 2);
const PASSWORD = __ENV.LOAD_PASSWORD || 'clave-de-carga-1';

const seconds = (d) => Number(d.replace(/s$/, ''));
const WARMUP_S = seconds(WARMUP_DURATION);
const NORMAL_S = seconds(NORMAL_DURATION);
const RAMP_S = 30;

// Proporción de respuestas servidas por la caché Redis del origen (cabecera `X-Cache`).
const cacheHit = new Rate('cache_hit_rate');
// Proporción de respuestas que el borde (Cloudflare) puede cachear (`Cache-Control` público con s-maxage).
const edgeCacheable = new Rate('edge_cacheable');
const loginOk = new Rate('auth_probe_ok');
const serverErrors = new Counter('server_errors_5xx');

export const options = {
  scenarios: {
    // Calienta la caché recorriendo todos los cursos y listados una vez: no cuenta para los umbrales.
    warmup: {
      executor: 'constant-vus',
      vus: 50,
      duration: WARMUP_DURATION,
      exec: 'warm',
    },
    // Carga normal: mide SC-001.
    normal: {
      executor: 'constant-arrival-rate',
      rate: NORMAL_RATE,
      timeUnit: '1s',
      duration: NORMAL_DURATION,
      startTime: `${WARMUP_S + 5}s`,
      preAllocatedVUs: 200,
      maxVUs: 1500,
      exec: 'visit',
    },
    // Pico: miles de visitantes recorriendo el catálogo a la vez. Mide SC-002.
    peak: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: `${RAMP_S}s`, target: PEAK_VUS },
        { duration: HOLD, target: PEAK_VUS },
        { duration: '10s', target: 0 },
      ],
      startTime: `${WARMUP_S + 5 + NORMAL_S + 5}s`,
      gracefulRampDown: '10s',
      exec: 'browse',
    },
    // SC-003: durante el pico alguien inicia sesión (baja tasa, cuentas sembradas).
    auth_probe: {
      executor: 'constant-arrival-rate',
      rate: AUTH_RATE,
      timeUnit: '1s',
      duration: HOLD,
      startTime: `${WARMUP_S + 5 + NORMAL_S + 5 + RAMP_S}s`,
      preAllocatedVUs: 5,
      maxVUs: 50,
      exec: 'authProbe',
    },
  },
  thresholds: {
    'http_req_duration{scenario:normal}': ['p(95)<1000'], // SC-001
    'http_req_duration{scenario:peak}': ['p(95)<2000'], // SC-002
    'http_req_failed{scenario:peak}': ['rate<0.01'], // SC-002
    'http_req_failed{scenario:normal}': ['rate<0.01'],
    'cache_hit_rate{scenario:normal}': ['rate>0.95'],
    'cache_hit_rate{scenario:peak}': ['rate>0.95'],
    'edge_cacheable{scenario:normal}': ['rate>0.99'],
    'edge_cacheable{scenario:peak}': ['rate>0.99'],
    'http_req_duration{scenario:auth_probe}': ['p(95)<1000'], // SC-003
    auth_probe_ok: ['rate>0.99'],
  },
};

// Los cursos populares concentran las visitas (como al abrir la inscripción de un curso popular).
function pick(list, popularShare = 0.8, popularCount = 10) {
  const head = Math.min(popularCount, list.length);
  return Math.random() < popularShare
    ? list[Math.floor(Math.random() * head)]
    : list[Math.floor(Math.random() * list.length)];
}

// Consultas canónicas (parámetros ordenados, sin valores por defecto): el borde y la caché las comparten.
const TERMS = [
  'sql',
  'python',
  'redes',
  'linux',
  'seguridad',
  'algoritmos',
  'java',
  'datos',
  'web',
  'cloud',
];
const LISTINGS = [
  '/courses',
  '/courses?page=2',
  '/courses?page=3',
  '/courses?sort=rating',
  '/courses?modality=free_limited',
  '/courses?modality=paid&sort=price_asc',
  '/courses?minRating=4',
  '/courses?maxPrice=8000&modality=paid',
  ...TERMS.map((t) => `/courses?q=${t}`),
  ...TERMS.slice(0, 5).map((t) => `/courses?minRating=3&q=${t}`),
  ...TERMS.slice(0, 5).map((t) => `/courses?modality=paid&q=${t}&sort=price_asc`),
];

export function setup() {
  const slugs = [];
  for (let page = 1; page <= 10 && slugs.length < 300; page++) {
    const res = http.get(`${BASE_URL}/courses?page=${page}&pageSize=50`);
    if (res.status !== 200) break;
    const items = res.json('items') || [];
    for (const c of items) slugs.push(c.slug);
    if (items.length < 50) break;
  }
  if (slugs.length === 0) {
    throw new Error(
      'No hay cursos publicados: ejecuta services/catalog/scripts/seed-load-courses.mjs',
    );
  }
  return { slugs };
}

function observe(res) {
  if (res.status >= 500) serverErrors.add(1);
  const ok = check(res, { 'estado 200': (r) => r.status === 200 });
  if (ok) {
    cacheHit.add(res.headers['X-Cache'] === 'HIT');
    const cc = res.headers['Cache-Control'] || '';
    edgeCacheable.add(cc.includes('public') && cc.includes('s-maxage'));
  }
}

// Una petición (escenario por tasa, sin pausa): listado con o sin búsqueda/filtros, detalle de un curso y, a veces, sus reseñas.
export function visit(data) {
  const roll = Math.random();
  if (roll < 0.35) {
    observe(http.get(`${BASE_URL}${pick(LISTINGS, 0.6, 8)}`, { tags: { name: 'GET /courses' } }));
  } else if (roll < 0.85) {
    observe(
      http.get(`${BASE_URL}/courses/${pick(data.slugs)}`, {
        tags: { name: 'GET /courses/{slug}' },
      }),
    );
  } else if (roll < 0.95) {
    observe(
      http.get(`${BASE_URL}/courses/${pick(data.slugs)}/reviews`, {
        tags: { name: 'GET /courses/{slug}/reviews' },
      }),
    );
  } else {
    observe(http.get(`${BASE_URL}/categories`, { tags: { name: 'GET /categories' } }));
  }
}

// Calentamiento: cada iteración pide el detalle y las reseñas de un curso distinto y un listado.
export function warm(data) {
  const n = __ITER * 50 + __VU;
  observe(http.get(`${BASE_URL}/courses/${data.slugs[n % data.slugs.length]}`));
  observe(http.get(`${BASE_URL}/courses/${data.slugs[n % data.slugs.length]}/reviews`));
  observe(http.get(`${BASE_URL}${LISTINGS[n % LISTINGS.length]}`));
  observe(http.get(`${BASE_URL}/categories`));
}

// Un visitante real: una página y una pausa de lectura antes de la siguiente (escenarios por VU).
export function browse(data) {
  visit(data);
  sleep(1 + Math.random() * 2);
}

// Sonda de SC-003: el inicio de sesión sigue respondiendo durante el pico del catálogo.
export function authProbe() {
  const n = Math.floor(Math.random() * 50);
  const res = http.post(
    `${AUTH_URL}/login`,
    JSON.stringify({ email: `load${n}@load.test`, password: PASSWORD }),
    { headers: { 'Content-Type': 'application/json' }, tags: { name: 'POST /login' } },
  );
  loginOk.add(res.status === 200);
}

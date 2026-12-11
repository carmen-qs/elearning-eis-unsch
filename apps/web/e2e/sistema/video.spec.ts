import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import ffmpeg from 'ffmpeg-static';

// Spec 015 (US4, T056) y spec 017 (T092): en la pila local con MinIO y el transcriptor falso (sin servicios externos):
//   1) subir → procesar → publicar → reproducir con subtítulos → preguntar al asistente; MinIO exige firma;
//   2) reemplazar el video del curso ya publicado: el alumno sigue viendo el anterior hasta que la Dirección aprueba.
// Para no tocar los cursos de la demo, la prueba crea su propio curso gratuito y lo retira al final.
// Cuentas de la pila (variables de entorno, sin valores aquí):
//   SISTEMA_DOCENTE_EMAIL / SISTEMA_DOCENTE_PASSWORD: una cuenta docente
//   SISTEMA_ALUMNO_EMAIL / SISTEMA_ALUMNO_PASSWORD: una cuenta de alumno
//   SISTEMA_DIRECCION_EMAIL / SISTEMA_DIRECCION_PASSWORD: la Dirección

const env = (k: string) => process.env[k] ?? '';
const NEEDED = [
  'SISTEMA_DOCENTE_EMAIL',
  'SISTEMA_DOCENTE_PASSWORD',
  'SISTEMA_ALUMNO_EMAIL',
  'SISTEMA_ALUMNO_PASSWORD',
  'SISTEMA_DIRECCION_EMAIL',
  'SISTEMA_DIRECCION_PASSWORD',
];
test.skip(
  NEEDED.some((k) => !env(k)),
  `Faltan variables: ${NEEDED.filter((k) => !env(k)).join(', ')}`,
);

type Who = 'DOCENTE' | 'ALUMNO' | 'DIRECCION';

/** WebM VP9 + Opus de `seconds` s (el Chromium de Playwright no trae H.264), con audio para la transcripción. */
function testVideo(seconds: number): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'sistema-video-'));
  const out = join(dir, 'clase.webm');
  execFileSync(ffmpeg as unknown as string, [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc=size=320x240:rate=15:duration=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-c:v',
    'libvpx-vp9',
    '-deadline',
    'realtime',
    '-cpu-used',
    '8',
    '-b:v',
    '200k',
    '-c:a',
    'libopus',
    '-shortest',
    '-y',
    out,
  ]);
  const buf = readFileSync(out);
  rmSync(dir, { recursive: true, force: true });
  return buf;
}

let first: Buffer;
let replacement: Buffer;
test.beforeAll(() => {
  first = testVideo(12);
  replacement = testVideo(8);
});

async function token(request: APIRequestContext, who: Who): Promise<string> {
  const res = await request.post('/api/auth/login', {
    data: { email: env(`SISTEMA_${who}_EMAIL`), password: env(`SISTEMA_${who}_PASSWORD`) },
  });
  expect(res.status(), `ingreso ${who}`).toBe(200);
  return ((await res.json()) as { accessToken: string }).accessToken;
}

async function call<T>(
  request: APIRequestContext,
  bearer: string,
  method: 'get' | 'post' | 'put',
  path: string,
  data?: unknown,
  ok = [200, 201],
): Promise<T> {
  const res = await request[method](`/api${path}`, {
    headers: { authorization: `Bearer ${bearer}` },
    ...(data === undefined ? {} : { data }),
  });
  expect(ok, `${method.toUpperCase()} ${path}: ${await res.text()}`).toContain(res.status());
  return (await res.json()) as T;
}

async function login(page: Page, who: Who, next: string) {
  await page.goto(`/ingresar?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill(env(`SISTEMA_${who}_EMAIL`));
  await page.getByLabel('Contraseña', { exact: true }).fill(env(`SISTEMA_${who}_PASSWORD`));
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/ingresar'));
}

/** La docente sube el video de la clase desde su panel y espera a que quede listo. */
async function upload(teacher: Page, courseId: string, lessonId: string, video: Buffer) {
  await teacher.goto(`/docente/${courseId}`);
  await expect(teacher.getByRole('heading', { name: 'Videos de las clases' })).toBeVisible();
  const status = teacher.getByTestId(`estado-video-${lessonId}`);
  const row = teacher.locator('li').filter({ has: status });
  await row.locator('input[type="file"]').setInputFiles({
    name: 'clase.webm',
    mimeType: 'video/webm',
    buffer: video,
  });
  await expect(teacher.getByText('Video subido. Lo estamos revisando')).toBeVisible();
  await expect
    .poll(
      async () => {
        await teacher.reload();
        return status.textContent();
      },
      { timeout: 120_000, intervals: [3_000] },
    )
    .toMatch(/^Listo/);
}

/** Duración del video que el alumno reproduce (recarga la clase cada vez). */
async function studentDuration(student: Page, url: string): Promise<number> {
  await student.goto(url);
  const player = student.getByTestId('player');
  await expect(player).toHaveAttribute('src', /X-Amz-Signature=/);
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(1);
  return player.evaluate((v: HTMLVideoElement) => Math.round(v.duration));
}

async function approvePending(request: APIRequestContext, director: string, courseId: string) {
  const { items } = await call<{ items: { id: string; courseId: string; status: string }[] }>(
    request,
    director,
    'get',
    '/catalog/director/submissions',
  );
  const pending = items.find((s) => s.courseId === courseId && s.status === 'pending');
  expect(pending, 'revisión pendiente del curso de prueba').toBeTruthy();
  await call(request, director, 'post', `/catalog/director/submissions/${pending!.id}/approve`, {});
}

test('video propio de punta a punta y reemplazo que espera la aprobación de la Dirección', async ({
  browser,
  request,
}) => {
  test.setTimeout(900_000);
  const teacherToken = await token(request, 'DOCENTE');
  const director = await token(request, 'DIRECCION');

  // 0) Curso gratuito de prueba con una clase
  const categories = await call<{ items?: { id: string }[] } | { id: string }[]>(
    request,
    teacherToken,
    'get',
    '/catalog/categories',
  );
  const categoryId = (Array.isArray(categories) ? categories : categories.items!)[0]!.id;
  const now = Date.now();
  const created = await call<{ id: string; slug: string; version: number }>(
    request,
    teacherToken,
    'post',
    '/catalog/teacher/courses',
    {
      title: `Curso de prueba e2e ${now}`,
      description: 'Curso temporal de la prueba de sistema de video; se retira al terminar.',
      categoryId,
      modality: 'free_limited',
      accessStart: new Date(now - 86_400_000).toISOString(),
      accessEnd: new Date(now + 30 * 86_400_000).toISOString(),
      minProgressPct: 70,
    },
  );
  const courseId = created.id;

  try {
    const withSyllabus = await call<{ sections: { lessons: { id: string }[] }[] }>(
      request,
      teacherToken,
      'put',
      `/catalog/teacher/courses/${courseId}/syllabus`,
      {
        version: created.version,
        sections: [{ title: 'Introducción', lessons: [{ title: 'Claves', durationSeconds: 12 }] }],
      },
    );
    const lessonId = withSyllabus.sections[0]!.lessons[0]!.id;

    // 1) La docente sube el video directo a MinIO; los subtítulos salen del transcriptor falso
    const teacher = await (await browser.newContext()).newPage();
    await login(teacher, 'DOCENTE', `/docente/${courseId}`);
    await upload(teacher, courseId, lessonId, first);
    await expect
      .poll(
        async () => {
          await teacher.reload();
          return teacher.getByTestId(`subtitulos-${lessonId}`).textContent();
        },
        { timeout: 180_000, intervals: [5_000] },
      )
      .toContain('Subtítulos: listos');

    // 2) Revisión inicial, publicación e inscripción gratuita del alumno
    await call(request, teacherToken, 'post', `/catalog/teacher/courses/${courseId}/submit`);
    await approvePending(request, director, courseId);
    const studentToken = await token(request, 'ALUMNO');
    await call(request, studentToken, 'post', '/purchase/enrollments/free', {
      courseSlug: created.slug,
    });

    // 3) El alumno reproduce con una URL firmada de MinIO y la pista de subtítulos
    const learnUrl = `/aprender/${created.slug}?clase=${lessonId}`;
    const student = await (await browser.newContext()).newPage();
    await login(student, 'ALUMNO', learnUrl);
    await expect.poll(() => studentDuration(student, learnUrl), { timeout: 60_000 }).toBe(12);
    const player = student.getByTestId('player');
    const track = player.locator('track[kind="subtitles"]');
    await expect(track).toHaveAttribute('src', /captions\.es\.vtt\?.*X-Amz-Signature=/);
    const vtt = await student.request.get((await track.getAttribute('src'))!);
    expect(vtt.status()).toBe(200);
    // Con el transcriptor falso o con Whisper real: al menos un subtítulo con su tiempo
    expect(await vtt.text()).toMatch(/^WEBVTT[\s\S]*-->/);

    // 4) Sin firma, MinIO no entrega el video
    const src = (await player.getAttribute('src'))!;
    const unsigned = await student.request.get(src.split('?')[0]!);
    expect(unsigned.status()).toBe(403);

    // 5) Spec 017: la docente reemplaza el video del curso publicado; queda en el borrador
    await upload(teacher, courseId, lessonId, replacement);
    expect(await studentDuration(student, learnUrl)).toBe(12);

    // La docente envía el cambio; mientras la Dirección no aprueba, el alumno sigue con el anterior
    await call(request, teacherToken, 'post', `/catalog/teacher/courses/${courseId}/submit`);
    expect(await studentDuration(student, learnUrl)).toBe(12);

    // 6) La Dirección aprueba: el alumno pasa al video nuevo, con subtítulos. «En pocos minutos» (US7, escenario 4):
    // progress guarda el temario de los alumnos hasta 5 min.
    await approvePending(request, director, courseId);
    await expect
      .poll(() => studentDuration(student, learnUrl), { timeout: 360_000, intervals: [15_000] })
      .toBe(8);
    await expect(track).toHaveAttribute('src', /captions\.es\.vtt\?.*X-Amz-Signature=/);
    const newVtt = await student.request.get((await track.getAttribute('src'))!);
    expect(newVtt.status()).toBe(200);
    expect(await newVtt.text()).toMatch(/^WEBVTT[\s\S]*-->/);

    // 7) El asistente ya tiene la clase aprobada: responde con la cita del minuto o, si la pregunta no se parece a la
    // transcripción (Whisper real sobre un tono), con el aviso «no se trató»; sin transcripción respondería con error.
    const toggle = student.getByRole('button', { name: /asistente/i }).first();
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    const panel = student.getByRole('region', { name: 'Asistente de la clase' });
    await expect
      .poll(
        async () => {
          await panel.getByLabel('Tu pregunta').fill('¿Qué es una clave primaria?');
          await panel.getByRole('button', { name: 'Enviar' }).click();
          return panel
            .getByRole('button', { name: /^Ir al minuto / })
            .or(panel.getByTestId('aviso-no-tratado'))
            .first()
            .waitFor({ state: 'visible', timeout: 20_000 })
            .then(() => true)
            .catch(() => false);
        },
        { timeout: 120_000, intervals: [10_000] },
      )
      .toBe(true);
  } finally {
    // El curso de prueba no queda en el catálogo público
    await request.post(`/api/catalog/director/courses/${courseId}/status`, {
      headers: { authorization: `Bearer ${director}` },
      data: { action: 'retire', reason: 'Curso temporal de la prueba de sistema de video.' },
    });
  }
});

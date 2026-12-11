import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import ffmpeg from 'ffmpeg-static';

// Spec 015 (US4, T056): subir → procesar → reproducir → subtítulos → preguntar al asistente, en la pila local con
// MinIO y el transcriptor falso (sin servicios externos). Datos de la pila (variables de entorno, sin valores aquí):
//   SISTEMA_DOCENTE_EMAIL / SISTEMA_DOCENTE_PASSWORD: docente dueña de SISTEMA_CURSO_ID (publicado)
//   SISTEMA_ALUMNO_EMAIL / SISTEMA_ALUMNO_PASSWORD: alumno inscrito en ese curso
//   SISTEMA_CURSO_ID, SISTEMA_CURSO_SLUG, SISTEMA_CLASE_ID: la clase cuyo video se reemplaza

const env = (k: string) => process.env[k] ?? '';
const NEEDED = [
  'SISTEMA_DOCENTE_EMAIL',
  'SISTEMA_DOCENTE_PASSWORD',
  'SISTEMA_ALUMNO_EMAIL',
  'SISTEMA_ALUMNO_PASSWORD',
  'SISTEMA_CURSO_ID',
  'SISTEMA_CURSO_SLUG',
  'SISTEMA_CLASE_ID',
];
test.skip(
  NEEDED.some((k) => !env(k)),
  `Faltan variables: ${NEEDED.filter((k) => !env(k)).join(', ')}`,
);

let webm: Buffer;
test.beforeAll(() => {
  // 12 s de WebM VP9 + Opus (el Chromium de Playwright no trae H.264): con audio para la transcripción.
  const dir = mkdtempSync(join(tmpdir(), 'sistema-video-'));
  const out = join(dir, 'clase.webm');
  execFileSync(ffmpeg as unknown as string, [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=320x240:rate=15:duration=12',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=12',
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
  webm = readFileSync(out);
  rmSync(dir, { recursive: true, force: true });
});

async function login(page: Page, who: 'DOCENTE' | 'ALUMNO', next: string) {
  await page.goto(`/ingresar?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill(env(`SISTEMA_${who}_EMAIL`));
  await page.getByLabel('Contraseña', { exact: true }).fill(env(`SISTEMA_${who}_PASSWORD`));
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/ingresar'));
}

test('docente sube, alumno reproduce con subtítulos y pregunta al asistente; MinIO exige firma', async ({
  browser,
}) => {
  const course = env('SISTEMA_CURSO_ID');
  const lesson = env('SISTEMA_CLASE_ID');

  // 1) La docente sube el video directo a MinIO y el catálogo lo valida
  const teacher = await (await browser.newContext()).newPage();
  await login(teacher, 'DOCENTE', `/docente/${course}`);
  await expect(teacher.getByRole('heading', { name: 'Videos de las clases' })).toBeVisible();
  const status = teacher.getByTestId(`estado-video-${lesson}`);
  const row = teacher.locator('li').filter({ has: status });
  await row.locator('input[type="file"]').setInputFiles({
    name: 'clase.webm',
    mimeType: 'video/webm',
    buffer: webm,
  });
  await expect(teacher.getByText('Video subido. Lo estamos revisando')).toBeVisible();
  await expect(status).toHaveText(/^Listo/, { timeout: 120_000 });

  // 2) Subtítulos con el transcriptor falso (el panel se refresca solo cada 15 s)
  await expect
    .poll(
      async () => {
        await teacher.reload();
        return teacher.getByTestId(`subtitulos-${lesson}`).textContent();
      },
      { timeout: 180_000, intervals: [5_000] },
    )
    .toContain('Subtítulos: listos');

  // 3) El alumno reproduce con una URL firmada de MinIO y la pista de subtítulos
  const student = await (await browser.newContext()).newPage();
  await login(student, 'ALUMNO', `/aprender/${env('SISTEMA_CURSO_SLUG')}?clase=${lesson}`);
  const player = student.getByTestId('player');
  await expect(player).toHaveAttribute('src', /X-Amz-Signature=/);
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(1);
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => Math.round(v.duration)))
    .toBe(12);
  const track = player.locator('track[kind="subtitles"]');
  await expect(track).toHaveAttribute('src', /captions\.es\.vtt\?.*X-Amz-Signature=/);
  const vtt = await student.request.get((await track.getAttribute('src'))!);
  expect(vtt.status()).toBe(200);
  expect(await vtt.text()).toMatch(/^WEBVTT[\s\S]*clave primaria/);

  // 4) Sin firma, MinIO no entrega el video
  const src = (await player.getAttribute('src'))!;
  const unsigned = await student.request.get(src.split('?')[0]!);
  expect(unsigned.status()).toBe(403);

  // 5) El asistente responde a partir de la transcripción, con la cita del minuto
  const toggle = student.getByRole('button', { name: /asistente/i }).first();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  const panel = student.getByRole('region', { name: 'Asistente de la clase' });
  await panel.getByLabel('Tu pregunta').fill('¿Qué es una clave primaria?');
  await panel.getByRole('button', { name: 'Enviar' }).click();
  await expect(panel.getByRole('button', { name: /^Ir al minuto / }).first()).toBeVisible({
    timeout: 60_000,
  });
});

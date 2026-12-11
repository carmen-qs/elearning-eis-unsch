import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import ffmpeg from 'ffmpeg-static';
import { expectAccessible, expectNoHorizontalScroll, resetGateway } from './helpers';

// Spec 015 (US1): el docente sube el video de una clase directo al almacenamiento (gateway simulado).

const COURSE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
let webm: Buffer;

test.beforeAll(() => {
  // WebM VP9 de 2 s: el Chromium de Playwright no trae H.264, así que lee la duración de un WebM.
  const dir = mkdtempSync(join(tmpdir(), 'video-e2e-'));
  const out = join(dir, 'clase.webm');
  execFileSync(ffmpeg as unknown as string, [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=160x120:rate=10',
    '-t',
    '2',
    '-c:v',
    'libvpx-vp9',
    '-b:v',
    '100k',
    '-y',
    out,
  ]);
  webm = readFileSync(out);
  rmSync(dir, { recursive: true, force: true });
});

test.beforeEach(async ({ page }) => resetGateway(page));

async function openEditor(page: Page) {
  await page.goto(`/ingresar?next=${encodeURIComponent(`/docente/${COURSE}`)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill('docente@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByRole('heading', { name: 'Videos de las clases' })).toBeVisible();
}

const input = (page: Page) => page.locator('input[type="file"]').first();
const status = (page: Page) => page.getByTestId('estado-video-sl1');

test('docente: sube un video, se procesa y queda listo; luego lo quita', async ({ page }) => {
  await openEditor(page);
  await expect(status(page)).toHaveText('Sin video');
  await expectAccessible(page);

  await input(page).setInputFiles({ name: 'clase.webm', mimeType: 'video/webm', buffer: webm });
  await expect(page.getByText('Video subido. Lo estamos revisando')).toBeVisible();
  await expect(status(page)).toHaveText(/Procesando el video|Listo/);
  await expect(status(page)).toHaveText(/^Listo/, { timeout: 15_000 });
  await expect(page.getByText('Reemplazar video')).toBeVisible();
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);

  await page.getByRole('button', { name: 'Quitar el video de «Modelo OSI»' }).click();
  await expect(status(page)).toHaveText('Sin video');
});

test('docente: el servidor rechaza un video con motivo en español', async ({ page }) => {
  await openEditor(page);
  await input(page).setInputFiles({ name: 'rechazo.webm', mimeType: 'video/webm', buffer: webm });
  await expect(
    page.getByText(/El último video se rechazó: Formato de video no compatible/),
  ).toBeVisible({
    timeout: 15_000,
  });
  await expect(status(page)).toHaveText('Sin video');
});

test('docente: un archivo que no es MP4 ni WebM se rechaza antes de subir', async ({ page }) => {
  await openEditor(page);
  await input(page).setInputFiles({
    name: 'clase.mov',
    mimeType: 'video/quicktime',
    buffer: Buffer.from('no es un video'),
  });
  await expect(page.getByText('Solo se aceptan videos MP4 o WebM')).toBeVisible();
  await expect(status(page)).toHaveText('Sin video');
});

import { expect, test, type Page } from '@playwright/test';
import { GATEWAY, expectAccessible, resetGateway } from './helpers';

// Spec 015 (US2): video de archivo firmado, subtítulos y renovación de la URL sin cortar.

test.beforeEach(async ({ page }) => resetGateway(page));

const control = (page: Page, q: string) => page.request.get(`${GATEWAY}/__control/playback?${q}`);
const calls = async (page: Page) =>
  (
    (await (await page.request.get(`${GATEWAY}/__control/state`)).json()) as {
      playbackCalls: number;
    }
  ).playbackCalls;

/** La docente dueña ve las clases sin inscribirse (el gateway simulado la trata como dueña). */
async function openAsTeacher(page: Page, next: string) {
  await page.goto(`/ingresar?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill('docente@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
}

test('archivo firmado con subtítulos; se renueva antes de vencer sin perder la posición', async ({
  page,
}) => {
  await page.clock.install();
  await control(page, 'ttl=100'); // vence en 100 s → se renueva a los 40 s
  await openAsTeacher(page, '/aprender/curso-1?clase=l1');
  const player = page.getByTestId('player');
  await expect(player).toHaveAttribute('src', /fake-video\.mp4\?firma=1$/);
  await expect(player).toHaveAttribute('crossorigin', 'anonymous');
  const track = player.locator('track');
  await expect(track).toHaveAttribute('kind', 'subtitles');
  await expect(track).toHaveAttribute('srclang', 'es');
  await expect(track).toHaveAttribute('src', /fake-captions\.vtt\?firma=1$/);
  expect(await calls(page)).toBe(1);

  await player.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 42;
  });
  await page.clock.fastForward(35_000);
  expect(await calls(page)).toBe(1); // todavía no
  await page.clock.fastForward(6_000);
  await expect(player).toHaveAttribute('src', /firma=2$/);
  await expect(track).toHaveAttribute('src', /firma=2$/);
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => Math.round(v.currentTime)))
    .toBe(42);
  // con el reloj del equipo adelantado (la vigencia ya «pasó»), no renueva en bucle: espera al menos 30 s
  const after = await calls(page);
  await page.clock.fastForward(20_000);
  expect(await calls(page)).toBe(after);
  await expectAccessible(page);
});

test('clase sin video y clase en proceso: aviso en español; el temario sigue', async ({ page }) => {
  await control(page, 'lesson=l2&video=none');
  await control(page, 'lesson=l3&video=processing');
  await openAsTeacher(page, '/aprender/curso-1?clase=l2');
  await expect(page.getByText('Esta clase aún no tiene video')).toBeVisible();
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Temario del curso' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: /Primer ejercicio/ }).click();
  await expect(page.getByText('El video se está procesando')).toBeVisible();
});

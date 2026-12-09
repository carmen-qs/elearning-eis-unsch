import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, expectNoHorizontalScroll, resetGateway } from './helpers';

// Rediseño (spec 014): catálogo vibrante (US2).

test.beforeEach(async ({ page }) => resetGateway(page));

const dots = (page: Page) => page.getByTestId('puntos');

test('portada: el buscador grande del hero lleva al catálogo filtrado', async ({ page }) => {
  await page.goto('/');
  const search = page.getByRole('searchbox', { name: 'Buscar cursos' });
  await expect(search).toBeVisible();
  await search.fill('SQL');
  await search.press('Enter');
  await expect(page).toHaveURL(/\/cursos\?q=SQL$/);
  await expect(page.getByRole('heading', { name: '1 curso' })).toBeVisible();
});

test('chips de categoría: filtran, marcan la seleccionada y conservan la búsqueda', async ({
  page,
}) => {
  await page.goto('/');
  const chips = page.getByRole('navigation', { name: 'Categorías' });
  await chips.getByRole('link', { name: 'Bases de datos' }).click();
  await expect(page).toHaveURL(/\/cursos\?category=bases-de-datos$/);
  const selected = page
    .getByRole('navigation', { name: 'Categorías' })
    .getByRole('link', { name: 'Bases de datos' });
  await expect(selected).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('heading', { name: '5 cursos' })).toBeVisible();

  await page.goto('/cursos?q=curso');
  await expect(
    page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: 'Redes' }),
  ).toHaveAttribute('href', '/cursos?q=curso&category=redes');
  await expect(
    page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: 'Todas' }),
  ).toHaveAttribute('aria-current', 'true');
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
});

test('tarjeta de curso: bloque de categoría, datos completos y una sola parada de teclado', async ({
  page,
}) => {
  await page.goto('/'); // «Cursos recientes»: el curso 15 es el primero
  const card = page.getByRole('listitem').filter({ hasText: 'Curso de prueba 15' });
  await expect(card.getByTestId('bloque-categoria')).toBeVisible();
  await expect(card).toContainText('Programación');
  await expect(card).toContainText('Docente: Dra. Rosa Quispe');
  await expect(card).toContainText('3 h 30 min');
  await expect(card).toContainText('4,5 (15 reseñas)');
  await expect(card).toContainText('S/ 199.00');
  await expect(card).toContainText('Ver curso');
  const stops = await card.evaluate(
    (li) =>
      li.querySelectorAll(
        'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ).length,
  );
  expect(stops).toBe(1);
  // toda la tarjeta lleva al detalle (también al tocar «Ver curso»)
  // «Ver curso» es visual: el clic lo recibe el enlace estirado del título que lo cubre
  await card.getByText('Ver curso').scrollIntoViewIfNeeded();
  const box = await card.getByText('Ver curso').boundingBox();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await expect(page).toHaveURL(/\/cursos\/curso-15$/);
});

test('hero: foto del letrero de la Escuela y palabra destacada que cambia', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('hero-foto')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Escuela de Ingeniería de Sistemas',
  );
  const word = page.getByTestId('palabra-rotativa');
  await expect(word).toHaveAttribute('aria-hidden', 'true');
  await expect(word).toHaveAttribute('data-rotando', 'true');
  const first = await word.textContent();
  await expect.poll(() => word.textContent(), { timeout: 8000 }).not.toBe(first);
});

test('hero: la palabra deja de cambiar cuando el hero sale de la pantalla (CPU)', async ({
  page,
}) => {
  await page.goto('/');
  const word = page.getByTestId('palabra-rotativa');
  await expect(word).toHaveAttribute('data-rotando', 'true');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(word).toHaveAttribute('data-rotando', 'false');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(word).toHaveAttribute('data-rotando', 'true');
});

test('hero: con movimiento reducido la palabra no cambia', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const word = page.getByTestId('palabra-rotativa');
  await expect(word).toHaveAttribute('data-rotando', 'false');
  const first = await word.textContent();
  await page.waitForTimeout(4000);
  expect(await word.textContent()).toBe(first);
});

test('fondo de puntos: decorativo y animado en la portada', async ({ page }) => {
  await page.goto('/');
  await expect(dots(page)).toHaveAttribute('aria-hidden', 'true');
  await expect(dots(page)).toHaveAttribute('data-animando', 'true');
  // solo en la portada
  await page.goto('/cursos');
  await expect(dots(page)).toHaveCount(0);
});

test('fondo de puntos: no se anima con movimiento reducido', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(dots(page)).toHaveAttribute('data-animando', 'false');
});

test('fondo de puntos: se pausa con la pestaña oculta y al salir de la vista', async ({ page }) => {
  await page.goto('/');
  await expect(dots(page)).toHaveAttribute('data-animando', 'true');

  const setVisibility = (state: 'hidden' | 'visible') =>
    page.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await setVisibility('hidden');
  await expect(dots(page)).toHaveAttribute('data-animando', 'false');
  await setVisibility('visible');
  await expect(dots(page)).toHaveAttribute('data-animando', 'true');

  // hueco del analyze: fuera de la vista también se detiene
  await page.setViewportSize({ width: 800, height: 400 });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(dots(page)).toHaveAttribute('data-animando', 'false');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(dots(page)).toHaveAttribute('data-animando', 'true');
});

test('portada y catálogo caben en 360 px y pasan axe en ambos modos', async ({ page }) => {
  for (const path of ['/', '/cursos', '/cursos/curso-1']) {
    await page.goto(path);
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
  }
});

// US3 (T038): clase con el asistente a la derecha, progreso, chip de cita y aviso «no se trató».
async function openLesson(page: Page) {
  await page.goto(`/ingresar?next=${encodeURIComponent('/comprar/curso-3')}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill('ana@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await page.getByRole('button', { name: 'Inscribirme gratis' }).click();
  await expect(page.getByText('¡Listo, estás inscrito!')).toBeVisible();
  await page.goto('/aprender/curso-3?clase=l1');
  await expect(page.getByTestId('player')).toBeVisible();
}

test('clase: video a la izquierda, asistente a la derecha y temario debajo', async ({ page }) => {
  test.skip(test.info().project.name !== 'escritorio', 'Disposición de escritorio');
  await resetGateway(page);
  await openLesson(page);
  const video = (await page.getByTestId('player').boundingBox())!;
  const panel = (await page.getByRole('region', { name: 'Asistente de la clase' }).boundingBox())!;
  const syllabus = (await page
    .getByRole('complementary', { name: 'Temario del curso' })
    .boundingBox())!;
  expect(panel.x).toBeGreaterThan(video.x + video.width - 1);
  expect(syllabus.y).toBeGreaterThan(video.y + video.height - 1);
  const bar = page.getByRole('progressbar');
  await expect(bar).toHaveAttribute('aria-valuenow', /^\d+$/);
  await expect(page.getByText(/% del curso completado/)).toBeVisible();
});

test('clase: la cita es un chip «▶ mm:ss» y «no se trató» es un aviso', async ({ page }) => {
  await resetGateway(page);
  await openLesson(page);
  const toggle = page.getByRole('button', { name: /asistente/i }).first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();

  await page.getByLabel('Tu pregunta').fill('¿Qué se instala primero?');
  await page.getByRole('button', { name: 'Enviar' }).click();
  const cite = page.getByRole('button', { name: 'Ir al minuto 02:05 del video' }).first();
  await expect(cite).toHaveText('▶ 02:05');
  await cite.click();
  await expect
    .poll(() =>
      page.getByTestId('player').evaluate((v: HTMLVideoElement) => Math.round(v.currentTime)),
    )
    .toBe(125);

  await page.getByLabel('Tu pregunta').fill('receta de ceviche');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByTestId('aviso-no-tratado')).toContainText(
    'Ese tema no se trató en esta clase.',
  );
  await expectAccessible(page);
});

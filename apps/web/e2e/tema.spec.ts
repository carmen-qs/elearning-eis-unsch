import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalScroll, resetGateway } from './helpers';

// Modo claro/oscuro (spec 014, US1): preferencia del sistema, botón, persistencia y sin parpadeo.

test.beforeEach(async ({ page }) => resetGateway(page));

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset['theme']);
const bodyBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const LIGHT_BG = 'rgb(246, 245, 252)'; // #F6F5FC
const DARK_BG = 'rgb(15, 13, 28)'; // #0F0D1C

test('por defecto sigue la preferencia del sistema', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/cursos');
  expect(await theme(page)).toBe('dark');
  expect(await bodyBg(page)).toBe(DARK_BG);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  expect(await theme(page)).toBe('light');
  expect(await bodyBg(page)).toBe(LIGHT_BG);
});

test('el botón cambia el tema, lo anuncia y lo recuerda al recargar y navegar', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const toDark = page.getByRole('button', { name: 'Activar modo oscuro' });
  await expect(toDark).toBeVisible();
  await toDark.click();
  expect(await theme(page)).toBe('dark');
  await expect(page.getByRole('button', { name: 'Activar modo claro' })).toBeVisible();
  expect(await bodyBg(page)).toBe(DARK_BG);

  await page.reload();
  expect(await theme(page)).toBe('dark');
  await page.goto('/ingresar');
  expect(await theme(page)).toBe('dark');

  await page.getByRole('button', { name: 'Activar modo claro' }).click();
  expect(await theme(page)).toBe('light');
  await page.reload();
  expect(await theme(page)).toBe('light');
});

test('sin parpadeo: con elección guardada el primer pintado ya usa ese tema', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() => localStorage.setItem('eis-tema', 'dark'));
  await page.goto('/cursos', { waitUntil: 'domcontentloaded' });
  // el script en línea del <head> corre antes de que se analice el <body>
  expect(await theme(page)).toBe('dark');
  expect(await bodyBg(page)).toBe(DARK_BG);
});

test('si el almacenamiento está bloqueado el botón sigue funcionando', async ({ page }) => {
  await page.addInitScript(() => {
    const fail = () => {
      throw new Error('almacenamiento bloqueado');
    };
    Object.defineProperty(window, 'localStorage', {
      get: () => ({ getItem: fail, setItem: fail, removeItem: fail }),
    });
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Activar modo oscuro' }).click();
  expect(await theme(page)).toBe('dark');
  expect(errors).toEqual([]);
});

// Hueco del analyze (FR-005): todo botón visible mide al menos 44 px de alto.
async function expectTallButtons(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, input[type=submit], a.rounded-btn')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !el.closest('[hidden]');
      })
      .filter((el) => el.getBoundingClientRect().height < 44 - 0.5)
      .map(
        (el) =>
          `${el.tagName.toLowerCase()} «${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim()}» ${Math.round(el.getBoundingClientRect().height)}px`,
      ),
  );
  expect(small).toEqual([]);
}

test('botones de al menos 44 px en las pantallas principales', async ({ page }) => {
  for (const path of ['/', '/cursos', '/cursos/curso-1', '/ingresar', '/registro']) {
    await page.goto(path);
    await expectTallButtons(page);
  }
});

// Hueco del analyze (WCAG 1.4.4 / 1.4.10): zoom al 200 % de una ventana de 1280 px ≈ 640 px CSS.
test('zoom al 200 %: sin desplazamiento horizontal', async ({ page }) => {
  test.skip(test.info().project.name !== 'escritorio', 'El zoom se simula desde el escritorio');
  await page.setViewportSize({ width: 640, height: 400 });
  for (const path of ['/', '/cursos', '/cursos/curso-1', '/ingresar', '/verificar']) {
    await page.goto(path);
    await expectNoHorizontalScroll(page);
  }
});

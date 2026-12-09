import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalScroll, resetGateway } from './helpers';

// Modo oscuro por defecto y claro opcional (spec 014, enmienda E-002): botón, persistencia y sin parpadeo.

test.beforeEach(async ({ page }) => resetGateway(page));

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset['theme']);
const bodyBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const LIGHT_BG = 'rgb(250, 247, 242)'; // #FAF7F2
const DARK_BG = 'rgb(11, 10, 8)'; // #0B0A08

test('por defecto abre en oscuro, aunque el sistema esté en claro', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/cursos');
  expect(await theme(page)).toBe('dark');
  expect(await bodyBg(page)).toBe(DARK_BG);
});

test('el botón cambia el tema, lo anuncia y lo recuerda al recargar y navegar', async ({
  page,
}) => {
  await page.goto('/');
  const toLight = page.getByRole('button', { name: 'Activar modo claro' });
  await expect(toLight).toBeVisible();
  await toLight.click();
  expect(await theme(page)).toBe('light');
  await expect(page.getByRole('button', { name: 'Activar modo oscuro' })).toBeVisible();
  expect(await bodyBg(page)).toBe(LIGHT_BG);

  await page.reload();
  expect(await theme(page)).toBe('light');
  await page.goto('/ingresar');
  expect(await theme(page)).toBe('light');

  await page.getByRole('button', { name: 'Activar modo oscuro' }).click();
  expect(await theme(page)).toBe('dark');
  await page.reload();
  expect(await theme(page)).toBe('dark');
});

test('sin parpadeo: con el claro guardado el primer pintado ya es claro', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('eis-tema', 'light'));
  await page.goto('/cursos', { waitUntil: 'domcontentloaded' });
  // el script en línea del <head> corre antes de que se analice el <body>
  expect(await theme(page)).toBe('light');
  expect(await bodyBg(page)).toBe(LIGHT_BG);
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
  await page.goto('/');
  await page.getByRole('button', { name: 'Activar modo claro' }).click();
  expect(await theme(page)).toBe('light');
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

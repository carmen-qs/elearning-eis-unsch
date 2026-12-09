import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const GATEWAY = 'http://127.0.0.1:8099';

export async function resetGateway(page: Page) {
  await page.request.get(`${GATEWAY}/__control/reset`);
}

async function axeViolations(page: Page, mode: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return results.violations.map(
    (v) =>
      `[${mode}] ${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes
        .slice(0, 3)
        .map((n) => n.target.join(' '))
        .join(' | ')}`,
  );
}

const setTheme = (page: Page, theme: string) =>
  page.evaluate(async (t) => {
    // sin transiciones: axe debe medir los colores finales, no un cuadro intermedio de `transition-colors`
    let freeze = document.getElementById('e2e-sin-transiciones');
    if (!freeze) {
      freeze = document.createElement('style');
      freeze.id = 'e2e-sin-transiciones';
      freeze.textContent = '*,*::before,*::after{transition:none!important}';
      document.head.append(freeze);
    }
    document.documentElement.dataset['theme'] = t;
    document.documentElement.style.colorScheme = t;
    // dos cuadros: que el navegador recalcule estilos antes de medir contraste
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, theme);

/** WCAG 2.1 A y AA con axe, en modo claro y en modo oscuro (spec 014): sin violaciones. */
export async function expectAccessible(page: Page) {
  // Next emite el <title> por streaming: se espera un momento; si no llega, axe lo reporta igual.
  await page.waitForFunction(() => document.title !== '', null, { timeout: 2000 }).catch(() => {});
  const original = await page.evaluate(() => document.documentElement.dataset['theme'] ?? 'light');
  const other = original === 'dark' ? 'light' : 'dark';
  const violations = [...(await axeViolations(page, original))];
  await setTheme(page, other);
  violations.push(...(await axeViolations(page, other)));
  await setTheme(page, original);
  expect(violations).toEqual([]);
}

/** Sin desplazamiento horizontal (importa sobre todo a 360 px). */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** El anunciador de rutas de Next también es `role=alert`: los avisos de la aplicación excluyen ese. */
export const appAlert = (page: Page) =>
  page.locator('[role="alert"]:not(#__next-route-announcer__)').first();

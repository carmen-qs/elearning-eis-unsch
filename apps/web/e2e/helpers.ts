import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const GATEWAY = 'http://127.0.0.1:8099';

export async function resetGateway(page: Page) {
  await page.request.get(`${GATEWAY}/__control/reset`);
}

/** WCAG 2.1 A y AA con axe: sin violaciones. */
export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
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

import { expect, test } from '@playwright/test';
import {
  GATEWAY,
  appAlert,
  expectAccessible,
  expectNoHorizontalScroll,
  resetGateway,
} from './helpers';

test.beforeEach(async ({ page }) => resetGateway(page));

test('inicio: cursos recientes, categorías y acceso al catálogo', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Escuela de Ingeniería de Sistemas',
  );
  await expect(page.getByRole('heading', { name: 'Cursos recientes' })).toBeVisible();
  await expect(page.locator('li').filter({ hasText: 'Docente: Dra. Rosa Quispe' })).toHaveCount(6);
  await expect(page.getByRole('link', { name: 'Programación', exact: true })).toBeVisible();
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('link', { name: 'Explorar los cursos' }).click();
  await expect(page).toHaveURL(/\/cursos$/);
});

test('catálogo: búsqueda, filtros combinados, URL compartible y limpiar', async ({ page }) => {
  await page.goto('/cursos');
  await expect(page.getByRole('heading', { name: '15 cursos' })).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel('Buscar', { exact: true }).fill('sql');
  await page.getByRole('button', { name: 'Aplicar filtros' }).click();
  await expect(page).toHaveURL(/q=sql/);
  await expect(page.getByRole('heading', { name: '1 curso' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Introducción a SQL' })).toBeVisible();

  await page.getByRole('link', { name: 'Limpiar filtros' }).click();
  await page.getByLabel('Modalidad', { exact: true }).selectOption('free_limited');
  await page.getByRole('button', { name: 'Aplicar filtros' }).click();
  await expect(page).toHaveURL(/modality=free_limited/);
  await expect(page.getByRole('heading', { name: '1 curso' })).toBeVisible();
  await expect(page.getByText('Gratis hasta el')).toBeVisible();
  // los filtros se reflejan en el formulario al recargar
  await page.reload();
  await expect(page.getByLabel('Modalidad', { exact: true })).toHaveValue('free_limited');
});

test('catálogo: precio, valoración y orden', async ({ page }) => {
  await page.goto('/cursos?minPrice=60&maxPrice=70&sort=price_asc');
  await expect(page.getByRole('heading', { name: /cursos?$/ })).toBeVisible();
  const prices = await page.locator('li p.font-bold').allTextContents();
  expect(prices.length).toBeGreaterThan(0);
  for (const p of prices) {
    const value = Number(p.replace('S/ ', ''));
    expect(value).toBeGreaterThanOrEqual(60);
    expect(value).toBeLessThanOrEqual(70);
  }
  await page.goto('/cursos?minRating=4.5');
  // el selector visual cambió con el rediseño (spec 014); se verifica lo mismo sobre la línea de datos
  const meta = await page.getByTestId('meta-curso').allTextContents();
  expect(meta.length).toBeGreaterThan(0);
  for (const t of meta) expect(t).not.toContain('Sin valoraciones');
});

test('catálogo: sin resultados muestra un mensaje y la salida para limpiar', async ({ page }) => {
  await page.goto('/cursos?q=zzzzzz');
  await expect(page.getByRole('heading', { name: 'Sin resultados' })).toBeVisible();
  await expect(page.getByText('No encontramos cursos con esos criterios.').first()).toBeVisible();
  await page.getByRole('link', { name: 'Limpiar todos los filtros' }).click();
  await expect(page).toHaveURL(/\/cursos$/);
});

test('catálogo: paginación conserva los filtros', async ({ page }) => {
  await page.goto('/cursos');
  await expect(page.getByText('Página 1 de 2')).toBeVisible();
  await page.getByRole('link', { name: /Siguiente/ }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText('Página 2 de 2')).toBeVisible();
  await page.getByRole('link', { name: /Anterior/ }).click();
  await expect(page.getByText('Página 1 de 2')).toBeVisible();
});

test('catálogo: error del backend muestra un estado de error con reintento', async ({ page }) => {
  await page.request.get(`${GATEWAY}/__control/catalog-down?on=1`);
  // consulta única: la caché de datos de 60 s (SC-004) serviría las ya vistas aunque el backend esté caído
  await page.goto(`/cursos?q=error${Date.now()}`);
  await expect(appAlert(page)).toContainText('No pudimos cargar esta información');
  await expect(page.getByRole('link', { name: 'Reintentar' }).first()).toBeVisible();
  await page.request.get(`${GATEWAY}/__control/catalog-down?on=0`);
  await page.getByRole('link', { name: 'Reintentar' }).first().click();
  await expect(page.getByRole('heading', { name: 'Sin resultados' })).toBeVisible();
});

test('detalle: datos, temario, reseñas y botón de compra', async ({ page }) => {
  await page.goto('/cursos/curso-1');
  await expect(page.getByRole('heading', { level: 1, name: 'Introducción a SQL' })).toBeVisible();
  await expect(page.getByText('Docente:').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Temario' })).toBeVisible();
  await expect(page.getByText('1. Fundamentos')).toBeVisible();
  await expect(page.getByText('02:05')).toBeVisible();
  await expect(page.getByText('Excelente curso, muy claro.').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Comprar el curso' })).toHaveAttribute(
    'href',
    '/comprar/curso-1',
  );
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
});

test('detalle: curso gratuito muestra su ventana de acceso', async ({ page }) => {
  await page.goto('/cursos/curso-3');
  await expect(page.getByText('Inscripción gratuita abierta').first()).toBeVisible();
  await expect(page.getByText('Avance mínimo para certificar: 80 %')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Inscribirme gratis' })).toBeVisible();
});

test('detalle: un curso inexistente muestra la página 404 en español', async ({ page }) => {
  const res = await page.goto('/cursos/no-existe');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'No encontramos lo que buscabas' })).toBeVisible();
  await expectAccessible(page);
});

test('teclado: el enlace "Saltar al contenido" lleva al contenido principal', async ({ page }) => {
  await page.goto('/cursos');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Saltar al contenido' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#contenido$/);
});

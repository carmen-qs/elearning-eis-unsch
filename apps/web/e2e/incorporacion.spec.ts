import { expect, test, type Browser, type Page } from '@playwright/test';
import { GATEWAY, appAlert, expectAccessible, resetGateway } from './helpers';

// Spec 017 (US2): la Dirección invita a un docente, el invitado acepta y la Dirección quita el rol.

test.beforeEach(async ({ page }) => resetGateway(page));

async function login(page: Page, email: string, next: string) {
  await page.goto(`/ingresar?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
}
const lastToken = async (page: Page) =>
  (
    (await (await page.request.get(`${GATEWAY}/__control/last-invitation`)).json()) as {
      token: string;
    }
  ).token;
/** Página en otra sesión del navegador (el invitado no comparte la sesión de la Dirección). */
const otherPage = async (browser: Browser, page: Page) =>
  (await browser.newContext({ viewport: page.viewportSize() })).newPage();

test('invitar, aceptar con una cuenta nueva y no poder reusar el enlace', async ({
  page,
  browser,
}) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion/docentes');
  await expect(page.getByRole('heading', { name: 'Docentes', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Docentes' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.getByRole('button', { name: 'Enviar invitación' }).click();
  await expect(page.getByText('El nombre debe tener entre 2 y 120 caracteres')).toBeVisible();
  await page.getByLabel('Nombre', { exact: true }).fill('Luis Huamán');
  await page.getByLabel('Correo', { exact: true }).fill('luis@unsch.edu.pe');
  await page.getByRole('button', { name: 'Enviar invitación' }).click();
  await expect(page.getByText('Invitación enviada a luis@unsch.edu.pe.')).toBeVisible();
  const list = page.getByRole('list', { name: 'Invitaciones' });
  await expect(list.getByText('Pendiente')).toBeVisible();
  await expectAccessible(page);

  const token = await lastToken(page);
  const guest = await otherPage(browser, page);
  await guest.goto(`/invitacion/${token}`);
  await expect(guest.getByText(/te invita a ser docente/)).toBeVisible();
  await expectAccessible(guest);
  await guest.getByLabel('Contraseña', { exact: true }).fill('una-clave-larga-1');
  await guest.getByLabel('Repite la contraseña').fill('otra-clave-larga-1');
  await guest.getByRole('button', { name: 'Crear mi cuenta docente' }).click();
  await expect(guest.getByText('Las contraseñas no coinciden')).toBeVisible();
  await guest.getByLabel('Repite la contraseña').fill('una-clave-larga-1');
  await guest.getByRole('button', { name: 'Crear mi cuenta docente' }).click();
  await expect(guest).toHaveURL(/\/docente$/);
  await expect(guest.getByRole('heading', { name: 'Mis cursos como docente' })).toBeVisible();

  // reusar el enlace
  await guest.goto(`/invitacion/${token}`);
  await expect(appAlert(guest)).toContainText('Esta invitación ya fue usada');
  await guest.context().close();

  await page.reload();
  await expect(list.getByText('Aceptada')).toBeVisible();
});

test('reenviar cambia el enlace y revocar lo invalida', async ({ page, browser }) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion/docentes');
  await page.getByLabel('Nombre', { exact: true }).fill('Marco Ccori');
  await page.getByLabel('Correo', { exact: true }).fill('marco@unsch.edu.pe');
  await page.getByRole('button', { name: 'Enviar invitación' }).click();
  const first = await lastToken(page);
  await page.getByRole('button', { name: 'Reenviar la invitación a marco@unsch.edu.pe' }).click();
  await expect(page.getByText(/El enlace anterior ya no sirve/)).toBeVisible();
  const second = await lastToken(page);
  expect(second).not.toBe(first);

  const guest = await otherPage(browser, page);
  await guest.goto(`/invitacion/${first}`);
  await expect(appAlert(guest)).toContainText('El enlace de invitación no es válido');

  await page.getByRole('button', { name: 'Revocar la invitación a marco@unsch.edu.pe' }).click();
  await expect(page.getByText('Invitación a marco@unsch.edu.pe revocada.')).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Invitaciones' }).getByText('Revocada'),
  ).toBeVisible();
  await guest.goto(`/invitacion/${second}`);
  await expect(appAlert(guest)).toContainText('revocó esta invitación');
  await guest.context().close();
});

test('quitar el rol: con cursos activos muestra la lista; sin cursos, procede', async ({
  page,
}) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion/docentes');
  await page.getByRole('tab', { name: 'Docentes' }).click();
  const teachers = page.getByRole('list', { name: 'Docentes' });
  await expect(teachers.getByText('Dra. Rosa Quispe', { exact: true })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Quitar el rol a Dra. Rosa Quispe' }).click();
  await page.getByRole('button', { name: 'Sí, quitar el rol' }).click();
  await expect(appAlert(page)).toContainText('No se puede quitar el rol a Dra. Rosa Quispe');
  await expect(appAlert(page)).toContainText('Introducción a SQL (Publicado)');

  await page.getByRole('button', { name: 'Quitar el rol a Pedro Sin Cursos' }).click();
  await page.getByRole('button', { name: 'Sí, quitar el rol' }).click();
  await expect(page.getByText('Pedro Sin Cursos ya no es docente.')).toBeVisible();
  await expect(teachers.getByText('Pedro Sin Cursos', { exact: true })).toHaveCount(0);

  await page.getByLabel('Buscar por nombre o correo').fill('rosa');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await expect(teachers.getByRole('listitem')).toHaveCount(1);
});

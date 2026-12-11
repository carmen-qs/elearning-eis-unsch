import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, resetGateway } from './helpers';

// Spec 017 (US7, FR-034 a FR-040): un docente nunca publica solo. Sus cambios a un curso publicado quedan en una
// versión en borrador hasta que la Dirección los apruebe.

test.beforeEach(async ({ page }) => resetGateway(page));

async function login(page: Page, email: string, next: string) {
  await page.goto(`/ingresar?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
}

test('el docente edita en borrador y la Dirección revisa las diferencias antes de decidir', async ({
  page,
  browser,
}) => {
  await login(page, 'docente@unsch.edu.pe', '/docente');
  await page.getByRole('link', { name: /Abrir el curso Introducción a SQL/ }).click();
  await expect(page.getByText(/quedan en una versión en borrador/)).toBeVisible();

  await page.getByLabel('Título', { exact: true }).fill('Introducción a SQL moderno');
  await page.getByRole('button', { name: 'Guardar los datos' }).click();
  await expect(page.getByText(/^Guardado en el borrador/)).toBeVisible();
  await expect(
    page.getByText('Estás editando una versión en borrador: los alumnos ven la publicada.'),
  ).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Enviar cambios a revisión' }).click();
  await expect(page.getByText('Tus cambios están en revisión.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar los datos' })).toBeDisabled();

  // La Dirección, en su propia sesión
  const dirCtx = await browser.newContext({ viewport: page.viewportSize() });
  const dir = await dirCtx.newPage();
  await login(dir, 'direccion@unsch.edu.pe', '/direccion/revision');
  await expect(dir.getByText(/Cambios a un curso publicado/)).toBeVisible();
  await dir.getByRole('button', { name: /Examinar Introducción a SQL moderno/ }).click();
  const diff = dir.getByRole('region', { name: 'Cambios propuestos' });
  await expect(diff).toContainText('Antes: Introducción a SQL');
  await expect(diff).toContainText('Ahora: Introducción a SQL moderno');
  await expect(diff.getByText('Bienvenida: video nuevo')).toBeVisible();
  await expect(diff.getByRole('button', { name: /Ver video nuevo/ })).toBeVisible();
  await expectAccessible(dir);

  await dir.getByRole('button', { name: 'Rechazar' }).click();
  await dir.getByLabel('Motivo del rechazo (lo verá el docente)').fill('El título es muy largo');
  await dir.getByRole('button', { name: 'Confirmar el rechazo' }).click();
  await expect(dir.getByText(/Examinar Introducción a SQL moderno/)).toHaveCount(0);
  await dirCtx.close();

  await page.reload();
  await expect(page.getByText('La Dirección rechazó tus cambios.')).toBeVisible();
  await expect(page.getByText('El título es muy largo')).toBeVisible();

  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Descartar el borrador' }).click();
  await expect(page.getByText(/^Borrador descartado/)).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Introducción a SQL', exact: true }),
  ).toBeVisible();
});

test('al aprobar, el borrador se publica y el docente vuelve a editar desde lo vigente', async ({
  page,
  browser,
}) => {
  await login(page, 'docente@unsch.edu.pe', '/docente');
  await page.getByRole('link', { name: /Abrir el curso Introducción a SQL/ }).click();
  await page.getByLabel('Precio (S/)', { exact: true }).fill('39');
  await page.getByRole('button', { name: 'Guardar los datos' }).click();
  await page.getByRole('button', { name: 'Enviar cambios a revisión' }).click();
  await expect(page.getByText('Tus cambios están en revisión.')).toBeVisible();

  const dirCtx = await browser.newContext({ viewport: page.viewportSize() });
  const dir = await dirCtx.newPage();
  await login(dir, 'direccion@unsch.edu.pe', '/direccion/revision');
  await dir.getByRole('button', { name: /Examinar Introducción a SQL/ }).click();
  await expect(dir.getByRole('region', { name: 'Cambios propuestos' })).toContainText('Precio');
  await dir.getByRole('button', { name: 'Autorizar', exact: true }).click();
  await expect(
    dir.getByText('Los cambios se publicarán de inmediato para los alumnos.'),
  ).toBeVisible();
  await dir.getByRole('button', { name: 'Sí, autorizar' }).click();
  await expect(dir.getByRole('button', { name: /Examinar Introducción a SQL/ })).toHaveCount(0);
  await dirCtx.close();

  await page.reload();
  await expect(page.getByText(/quedan en una versión en borrador/)).toBeVisible();
  await expect(page.getByText('Tus cambios están en revisión.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Guardar los datos' })).toBeEnabled();
});

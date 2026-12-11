import { expect, test, type Page } from '@playwright/test';
import { LEGAL } from '../src/lib/legal';
import { expectAccessible, resetGateway } from './helpers';

// Spec 018: páginas legales y Libro de Reclamaciones virtual.

test.beforeEach(async ({ page }) => resetGateway(page));

async function login(page: Page, email: string, next: string) {
  await page.goto(`/ingresar?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
}

test('el pie de página muestra los datos del proveedor y lleva a las tres páginas legales', async ({
  page,
}) => {
  await page.goto('/cursos');
  const legal = page.getByRole('navigation', { name: 'Información legal' });
  await expect(page.getByRole('contentinfo')).toContainText(
    `${LEGAL.razonSocial} · RUC ${LEGAL.ruc}`,
  );

  await legal.getByRole('link', { name: 'Términos y condiciones' }).click();
  await expect(
    page.getByRole('heading', { name: 'Términos y condiciones', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('main')).toContainText(LEGAL.ruc);
  await expectAccessible(page);

  await legal.getByRole('link', { name: 'Política de privacidad' }).click();
  await expect(
    page.getByRole('heading', { name: 'Política de privacidad', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Ley N.° 29733');
  await expectAccessible(page);

  await legal.getByRole('link', { name: 'Libro de Reclamaciones' }).click();
  await expect(
    page.getByRole('heading', { name: 'Libro de Reclamaciones', level: 1 }),
  ).toBeVisible();
});

test('el checkout enlaza los términos, la privacidad y el Libro de Reclamaciones', async ({
  page,
}) => {
  await login(page, 'ana@unsch.edu.pe', '/comprar/curso-2');
  const notice = page.getByText(/Al pagar aceptas los/);
  await expect(notice).toBeVisible();
  await expect(notice.getByRole('link', { name: 'Términos y condiciones' })).toHaveAttribute(
    'href',
    '/terminos',
  );
  await expect(notice.getByRole('link', { name: 'Política de privacidad' })).toHaveAttribute(
    'href',
    '/privacidad',
  );
  await expect(notice.getByRole('link', { name: 'Libro de Reclamaciones' })).toHaveAttribute(
    'href',
    '/libro-de-reclamaciones',
  );
});

test('sin cuenta: registrar un reclamo, ver la hoja con su número y que la Dirección lo vea', async ({
  page,
}) => {
  await page.goto('/libro-de-reclamaciones');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Enviar la hoja' }).click();
  await expect(page.getByText('Revisa los campos marcados.')).toBeVisible();
  await expect(page.getByText('Escribe tu nombre completo')).toBeVisible();
  await expect(page.getByText('Confirma que los datos son correctos')).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel('Nombre completo').fill('Rosa Huamán Quispe');
  await page.getByLabel('Número de documento').fill('12345678');
  await page.getByLabel('Domicilio', { exact: true }).fill('Jr. Lima 123, Ayacucho');
  await page.getByLabel('Teléfono', { exact: true }).fill('966123456');
  await page.getByLabel('Correo', { exact: true }).fill('rosa@example.com');
  await page.getByLabel('Curso o servicio', { exact: true }).fill('Introducción a SQL');
  await page.getByLabel('Monto reclamado en soles (opcional)').fill('49.90');
  await page
    .getByLabel('Detalle', { exact: true })
    .fill('Pagué el curso y no puedo ver la segunda clase.');
  await page.getByLabel('Pedido', { exact: true }).fill('Que la habiliten.');
  await page.getByLabel('Declaro que los datos de esta hoja son correctos.').check();
  await page.getByRole('button', { name: 'Enviar la hoja' }).click();

  const sheet = page.getByRole('region', { name: 'Hoja de reclamación N.° 000001-2026' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Enviamos una copia a rosa@example.com');
  await expect(sheet).toContainText('S/ 49.90');
  await expect(sheet).toContainText('15 días hábiles');
  await expectAccessible(page);

  await login(page, 'direccion@unsch.edu.pe', '/direccion/reclamaciones');
  const list = page.getByRole('list', { name: 'Hojas de reclamación' });
  await expect(list).toContainText('N.° 000001-2026');
  await expect(list).toContainText('Rosa Huamán Quispe');
  await list.getByText('N.° 000001-2026').click();
  await expect(list).toContainText('Que la habiliten.');
  await expectAccessible(page);
});

test('un estudiante no ve el registro', async ({ page }) => {
  await login(page, 'ana@unsch.edu.pe', '/direccion/reclamaciones');
  await expect(page.getByRole('list', { name: 'Hojas de reclamación' })).toHaveCount(0);
});

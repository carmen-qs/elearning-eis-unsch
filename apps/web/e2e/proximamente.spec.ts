import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, resetGateway } from './helpers';

// Spec 017 (US5, FR-026, FR-027, FR-041): «Próximamente», publicar y retirar del catálogo.

test.beforeEach(async ({ page }) => resetGateway(page));

async function login(page: Page, email: string, next: string) {
  await page.goto(`/ingresar?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
}

test('un curso «Próximamente» se ve en el catálogo con su etiqueta y no se puede comprar', async ({
  page,
}) => {
  await page.goto('/cursos?q=Ciberseguridad');
  const card = page.getByRole('listitem').filter({ hasText: 'Ciberseguridad básica' });
  await expect(card).toContainText('Próximamente');
  await expect(card).toContainText('Docente: Dra. Rosa Quispe');
  await expectAccessible(page);

  await card.getByRole('link', { name: 'Ciberseguridad básica' }).click();
  await expect(
    page.getByRole('heading', { name: 'Ciberseguridad básica', level: 1 }),
  ).toBeVisible();
  const aside = page.getByRole('complementary', { name: 'Inscripción' });
  await expect(aside).toContainText('Próximamente: este curso aún no está a la venta.');
  await expect(aside.getByRole('link', { name: /Comprar|Inscribirme/ })).toHaveCount(0);
  await expectAccessible(page);

  // ni entrando directo a la compra
  await login(page, 'ana@unsch.edu.pe', '/comprar/curso-12');
  await expect(page.getByText('Este curso aún no está disponible. Vuelve pronto.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Pagar/ })).toHaveCount(0);
});

test('la Dirección pasa un curso a «Próximamente», lo publica y lo retira con motivo', async ({
  page,
}) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion/cursos');
  await page.getByRole('link', { name: 'Introducción a SQL' }).click();
  const section = page.getByRole('region', { name: 'Estado en el catálogo' });
  await section.getByRole('button', { name: 'Pasar a «Próximamente»' }).click();
  await expect(
    page.getByText('El curso se muestra como «Próximamente» y no se vende.'),
  ).toBeVisible();
  await expect(page.getByText(/^Próximamente · Docente:/)).toBeVisible();

  await section.getByRole('button', { name: 'Publicar' }).click();
  await expect(page.getByText('Curso publicado: ya se puede comprar.')).toBeVisible();

  await section.getByRole('button', { name: 'Retirar del catálogo' }).click();
  await section.getByLabel('Motivo del retiro').fill('corto');
  await section.getByRole('button', { name: 'Sí, retirar del catálogo' }).click();
  await expect(
    section.getByText('Indica el motivo del retiro (entre 10 y 500 caracteres).'),
  ).toBeVisible();
  await section.getByLabel('Motivo del retiro').fill('Contenido desactualizado para el ciclo 2027');
  await expectAccessible(page);
  await section.getByRole('button', { name: 'Sí, retirar del catálogo' }).click();
  await expect(
    page.getByText('Curso retirado del catálogo. Quienes lo compraron conservan el acceso.'),
  ).toBeVisible();
  await expect(page.getByText(/^Borrador · Docente:/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Estado en el catálogo' })).toHaveCount(0);

  // queda en el historial de cursos
  await page.goto('/direccion/docentes');
  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Cursos' }).click();
  const history = page.getByRole('list', { name: 'Historial de cursos' });
  await expect(history).toContainText('Curso retirado · Introducción a SQL');
  await expect(history).toContainText('Estado cambiado · Introducción a SQL');
});

test('autorizar la primera publicación como «Próximamente»', async ({ page }) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion/revision');
  await page.getByRole('button', { name: /Examinar Redes para principiantes/ }).click();
  await page.getByRole('button', { name: 'Autorizar', exact: true }).click();
  await page.getByRole('button', { name: 'Autorizar como «Próximamente»' }).click();
  await expect(page.getByText('Redes para principiantes')).toHaveCount(0);
  await page.goto('/direccion/cursos');
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Redes para principiantes' }),
  ).toContainText('Próximamente');
});

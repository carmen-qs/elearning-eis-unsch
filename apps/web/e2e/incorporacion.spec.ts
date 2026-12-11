import { expect, test, type Browser, type Page } from '@playwright/test';
import { GATEWAY, appAlert, expectAccessible, resetGateway } from './helpers';

// Spec 017 (US1, US2): postular para enseñar, invitar a un docente y quitar el rol.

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
  await page.getByRole('tab', { name: 'Invitaciones' }).click();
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
  await page.getByRole('tab', { name: 'Invitaciones' }).click();
  await expect(list.getByText('Aceptada')).toBeVisible();
});

test('reenviar cambia el enlace y revocar lo invalida', async ({ page, browser }) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion/docentes');
  await page.getByRole('tab', { name: 'Invitaciones' }).click();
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

// ---- US1: postular para enseñar

async function apply(page: Page) {
  await page.getByLabel('Especialidad').fill('Bases de datos');
  await page
    .getByLabel('Presentación')
    .fill('Ingeniera de sistemas con 6 años enseñando bases de datos en institutos de Ayacucho.');
  await page
    .getByLabel('Enlace a tu CV o perfil profesional')
    .fill('https://www.linkedin.com/in/ana');
  await page.getByLabel('Título del curso que propones').fill('SQL desde cero');
  await page
    .getByLabel('Resumen del curso')
    .fill('Consultas, índices y diseño de tablas con ejemplos reales.');
  await page.getByRole('button', { name: 'Enviar mi solicitud' }).click();
  await expect(page.getByText('Tu solicitud está en revisión.')).toBeVisible();
}

test('sin sesión, «Enseña en EIS-UNSCH» explica el programa y pide ingresar', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Enseña en EIS-UNSCH' }).click();
  await expect(page.getByRole('heading', { name: 'Enseña en EIS-UNSCH', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ingresar para postular' })).toBeVisible();
  await expectAccessible(page);
});

test('postular y aprobar: el alumno pasa a ver el panel docente', async ({ page, browser }) => {
  await login(page, 'ana@unsch.edu.pe', '/ensena');
  await page.getByRole('button', { name: 'Enviar mi solicitud' }).click();
  await expect(page.getByText('La especialidad debe tener entre 3 y 120 caracteres')).toBeVisible();
  await page.getByLabel('Enlace a tu CV o perfil profesional').fill('http://inseguro.pe');
  await page.getByRole('button', { name: 'Enviar mi solicitud' }).click();
  await expect(page.getByText(/debe empezar con https/).first()).toBeVisible();
  await expectAccessible(page);
  await apply(page);

  const dir = await otherPage(browser, page);
  await login(dir, 'direccion@unsch.edu.pe', '/direccion/docentes');
  const list = dir.getByRole('list', { name: 'Solicitudes pendientes' });
  await expect(list.getByText('SQL desde cero')).toBeVisible();
  await expectAccessible(dir);
  await dir.getByRole('button', { name: 'Aprobar la solicitud de Ana Quispe' }).click();
  await expect(dir.getByText('Ana Quispe ahora es docente.')).toBeVisible();
  await expect(dir.getByText('No hay solicitudes pendientes.')).toBeVisible();
  await dir.context().close();

  await page.reload();
  await expect(page.getByText('Tu cuenta ya es docente.')).toBeVisible();
  await page.getByRole('link', { name: 'Ir a mi panel docente' }).click();
  await expect(page.getByRole('heading', { name: 'Mis cursos como docente' })).toBeVisible();
});

test('rechazar con motivo: el alumno ve el motivo y la fecha para volver a postular', async ({
  page,
  browser,
}) => {
  await login(page, 'ana@unsch.edu.pe', '/ensena');
  await apply(page);

  const dir = await otherPage(browser, page);
  await login(dir, 'direccion@unsch.edu.pe', '/direccion/docentes');
  await dir.getByRole('button', { name: 'Rechazar la solicitud de Ana Quispe' }).click();
  await dir.getByRole('button', { name: 'Confirmar el rechazo' }).click();
  await expect(dir.getByText('El motivo debe tener entre 10 y 500 caracteres')).toBeVisible();
  await dir.getByLabel('Motivo del rechazo').fill('Falta experiencia comprobable en el tema');
  await dir.getByRole('button', { name: 'Confirmar el rechazo' }).click();
  await expect(dir.getByText('Solicitud de Ana Quispe rechazada.')).toBeVisible();
  await dir.context().close();

  await page.reload();
  await expect(appAlert(page)).toContainText('Motivo: Falta experiencia comprobable en el tema');
  await expect(appAlert(page)).toContainText('Podrás volver a postular desde el');
  await expect(page.getByRole('button', { name: 'Enviar mi solicitud' })).toHaveCount(0);
  await expectAccessible(page);
});

// ---- US3: transferir un curso

test('transferir un curso: la Dirección ve el docente nuevo y la anterior ya no lo administra', async ({
  page,
  browser,
}) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion/cursos');
  await expect(page.getByRole('heading', { name: 'Cursos', level: 1 })).toBeVisible();
  await page.getByLabel('Buscar por título o docente').fill('sql');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await page.getByRole('link', { name: 'Introducción a SQL' }).click();
  await expect(page.getByText('Docente: Dra. Rosa Quispe')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Transferir' }).click();
  await expect(page.getByText('Elige el docente que recibirá el curso.')).toBeVisible();
  await page
    .getByLabel('Docente que lo recibe')
    .selectOption({ label: 'Pedro Sin Cursos (pedro@unsch.edu.pe)' });
  await page.getByRole('button', { name: 'Transferir' }).click();
  await expect(page.getByText('El curso ahora es de Pedro Sin Cursos.')).toBeVisible();
  await expect(page.getByText('Docente: Pedro Sin Cursos')).toBeVisible();

  // El catálogo público se renueva por la caché (lo prueba la integración de catalog); aquí, el listado de la Dirección.
  await page.getByRole('link', { name: '← Volver a los cursos' }).click();
  await expect(page.getByRole('list', { name: 'Cursos' })).toContainText('Introducción a SQL');
  await expect(
    page.getByRole('list', { name: 'Cursos' }).getByRole('listitem').first(),
  ).toContainText('Pedro Sin Cursos');

  const pub = await otherPage(browser, page);
  await login(pub, 'docente@unsch.edu.pe', '/docente');
  await expect(pub.getByRole('heading', { name: 'Mis cursos como docente' })).toBeVisible();
  await expect(pub.getByText('Redes para principiantes').first()).toBeVisible();
  await expect(pub.getByText('Introducción a SQL')).toHaveCount(0);
  await pub.context().close();
});

// ---- US4: historial

test('el historial muestra quién invitó y quitó el rol, y las transferencias de cursos', async ({
  page,
}) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion/cursos');
  await page.getByRole('link', { name: 'Redes para principiantes' }).click();
  await page.getByLabel('Docente que lo recibe').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Transferir' }).click();
  await expect(page.getByText(/El curso ahora es de/)).toBeVisible();
  await page.goto('/direccion/docentes');
  await page.getByRole('tab', { name: 'Invitaciones' }).click();
  await page.getByLabel('Nombre', { exact: true }).fill('Luis Huamán');
  await page.getByLabel('Correo', { exact: true }).fill('luis@unsch.edu.pe');
  await page.getByRole('button', { name: 'Enviar invitación' }).click();
  await expect(page.getByText('Invitación enviada a luis@unsch.edu.pe.')).toBeVisible();
  await page.getByRole('tab', { name: 'Docentes' }).click();
  await page.getByRole('button', { name: 'Quitar el rol a Pedro Sin Cursos' }).click();
  await page.getByRole('button', { name: 'Sí, quitar el rol' }).click();
  await expect(page.getByText('Pedro Sin Cursos ya no es docente.')).toBeVisible();

  await page.getByRole('tab', { name: 'Historial' }).click();
  const people = page.getByRole('list', { name: 'Historial de docentes' });
  await expect(people.getByRole('listitem')).toHaveCount(2);
  await expect(people.getByRole('listitem').first()).toContainText('Rol Docente quitado');
  await expect(people.getByRole('listitem').first()).toContainText('por Dirección EIS');
  await expect(people.getByRole('listitem').first()).toContainText('a Pedro Sin Cursos');
  await expect(people).toContainText('a luis@unsch.edu.pe');
  await page.getByLabel('Tipo').selectOption({ label: 'Invitación enviada' });
  await expect(people.getByRole('listitem')).toHaveCount(1);
  await expectAccessible(page);

  await page.goto('/direccion/docentes');
  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Cursos' }).click();
  await expect(page.getByRole('list', { name: 'Historial de cursos' })).toContainText(
    'Curso transferido · Redes para principiantes',
  );
});

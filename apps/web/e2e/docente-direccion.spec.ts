import { expect, test, type Page } from '@playwright/test';
import {
  GATEWAY,
  appAlert,
  expectAccessible,
  expectNoHorizontalScroll,
  resetGateway,
} from './helpers';

// Spec 010: docente y Dirección contra el gateway simulado.

test.beforeEach(async ({ page }) => resetGateway(page));

async function login(page: Page, email: string, next: string) {
  await page.goto(`/ingresar?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
}
const adminState = async (page: Page) =>
  (await page.request.get(`${GATEWAY}/__control/admin-state`)).json() as Promise<{
    statuses: string[];
    roleChanges: Array<{ role: string }>;
    hidden: string[];
    reviewPlaybackCalls: number;
  }>;

test('docente: crea un borrador, lo envía a revisión y ve las estadísticas', async ({ page }) => {
  await login(page, 'docente@unsch.edu.pe', '/docente');
  await expect(page.getByRole('heading', { name: 'Mis cursos como docente' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Crear un curso' }).click();
  await page.getByRole('button', { name: 'Crear el borrador' }).click();
  await expect(page.getByText('El título debe tener al menos 5 caracteres')).toBeVisible();
  await page.getByLabel('Título', { exact: true }).fill('Estructuras de datos');
  await page.getByLabel('Categoría', { exact: true }).selectOption({ label: 'Programación' });
  await page.getByLabel('Precio (S/)', { exact: true }).fill('59');
  await page.getByRole('button', { name: 'Crear el borrador' }).click();
  await expect(page.getByRole('heading', { name: 'Estructuras de datos' })).toBeVisible();
  await page.getByRole('button', { name: 'Enviar a revisión' }).click();
  await expect(page.getByText('Enviado a revisión')).toBeVisible();
  expect((await adminState(page)).statuses).toContain('Estructuras de datos:in_review');

  await page.goto('/docente');
  await page.getByRole('link', { name: /Abrir el curso Introducción a SQL/ }).click();
  await expect(page.getByText('Avance de tus estudiantes')).toBeVisible();
  await expect(
    page.getByText('Cifras agregadas: no se muestran nombres de estudiantes.'),
  ).toBeVisible();
  await expect(page.getByText('¿Qué es una clave primaria?')).toBeVisible();
});

test('docente: «Ver clase» abre la clase publicada sin inscribirse (spec 015)', async ({
  page,
}) => {
  await login(page, 'docente@unsch.edu.pe', '/docente');
  await page.getByRole('link', { name: /Abrir el curso Introducción a SQL/ }).click();
  // Spec 015 (US3): subtítulos fallidos → motivo y reintento
  const subs = page.getByTestId('subtitulos-l1');
  await expect(subs).toContainText('Subtítulos: no se pudieron generar');
  await expect(subs).toContainText('Motivo: HTTP 503');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Reintentar subtítulos de «Bienvenida»' }).click();
  await expect(subs).toContainText('Subtítulos: en cola');
  await expect(page.getByRole('button', { name: /Reintentar subtítulos/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'Ver clase «Bienvenida»' }).click();
  await expect(page).toHaveURL(/\/aprender\/curso-1\?clase=l1/);
  await expect(page.getByTestId('player')).toHaveAttribute('src', /fake-video\.mp4/);
});

test('docente: un estudiante no entra al área del docente', async ({ page }) => {
  await login(page, 'ana@unsch.edu.pe', '/docente');
  await expect(page.getByText(/no tienes permiso|Solo para docentes/i).first()).toBeVisible();
});

test('Dirección: autoriza y rechaza con motivo', async ({ page }) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion/revision');
  await expect(page.getByRole('heading', { name: 'Revisión de cursos' })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: /Examinar Redes para principiantes/ }).click();
  await expect(
    page.getByRole('region', { name: 'Clases de Redes para principiantes' }),
  ).toContainText('Capas · Modelo OSI');
  // Spec 015 (FR-028): número de clases sin video listo
  await expect(page.getByText('Sin video:')).toBeVisible();
  // Spec 015 (FR-030): la Dirección ve el video de una clase antes de autorizar (URL firmada y subtítulos)
  await page.getByRole('button', { name: 'Ver video de «Modelo OSI»' }).click();
  const player = page.getByTestId('player');
  await expect(player).toHaveAttribute('src', /\/fake-video\.mp4\?firma=\d+/);
  await expect(player.locator('track[kind="subtitles"]')).toHaveAttribute(
    'src',
    /\/fake-captions\.vtt\?firma=\d+/,
  );
  await expect(player).toHaveAccessibleName('Video de la clase Modelo OSI');
  expect((await adminState(page)).reviewPlaybackCalls).toBe(1);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Cerrar video de «Modelo OSI»' }).click();
  await expect(player).toHaveCount(0);
  await page.getByRole('button', { name: 'Autorizar', exact: true }).click();
  await page.getByRole('button', { name: 'Sí, autorizar' }).click();
  await expect(page.getByText('Redes para principiantes')).toHaveCount(0);
  expect((await adminState(page)).statuses).toContain('Redes para principiantes:published');

  await page.getByRole('button', { name: /Examinar Algoritmos avanzados/ }).click();
  await page.getByRole('button', { name: 'Rechazar', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar el rechazo' }).click();
  await expect(appAlert(page)).toContainText('al menos 5 caracteres');
  await page
    .getByLabel('Motivo del rechazo (lo verá el docente)')
    .fill('Falta el temario completo');
  await page.getByRole('button', { name: 'Confirmar el rechazo' }).click();
  await expect(page.getByText('No hay cursos pendientes de revisión.')).toBeVisible();
  expect((await adminState(page)).statuses).toContain('Algoritmos avanzados:rejected');
});

test('Dirección: categorías y cupones', async ({ page }) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion/categorias');
  await page.getByLabel('Nombre', { exact: true }).first().fill('Inteligencia artificial');
  await page.getByRole('button', { name: 'Crear la categoría' }).click();
  await expect(page.getByText('Categoría creada.')).toBeVisible();
  await expect(page.getByText('Inteligencia artificial').first()).toBeVisible();
  await expectAccessible(page);

  await page.goto('/direccion/cupones');
  await page.getByRole('button', { name: 'Crear el cupón' }).click();
  await expect(page.getByText('El código lleva de 3 a 40 letras')).toBeVisible();
  await page.getByLabel('Código', { exact: true }).fill('BIENVENIDA20');
  await page.getByLabel('Descuento (%)', { exact: true }).fill('20');
  await page.getByLabel('Válido hasta (hora de Lima)').fill('2026-12-31T23:59');
  await page.getByRole('button', { name: 'Crear el cupón' }).click();
  await expect(page.getByText('Cupón creado.')).toBeVisible();
  await expect(page.getByText('BIENVENIDA20', { exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Desactivar el cupón BIENVENIDA20' }).click();
  await expect(page.getByText('Desactivado', { exact: true })).toBeVisible();
});

test('Dirección: métricas, reseñas y seguridad', async ({ page }) => {
  await login(page, 'direccion@unsch.edu.pe', '/direccion');
  await expect(page.getByRole('heading', { name: 'Panel de la Dirección' })).toBeVisible();
  await expect(
    page
      .getByText('S/ 4410.00')
      .or(page.getByText(/4[.,]?410/))
      .first(),
  ).toBeVisible();
  await expect(page.getByText('¿Cómo uso JOIN?')).toBeVisible();
  await expectAccessible(page);

  await page.goto('/direccion/resenas');
  await page.getByLabel(/Identificador del curso/).fill('curso-1');
  await page.getByRole('button', { name: 'Ver las reseñas' }).click();
  await page.getByRole('button', { name: /Ocultar la reseña de Luis Mamani/ }).click();
  await expect(page.getByRole('button', { name: 'Ocultar la reseña' })).toBeDisabled();
  await page.getByLabel('Motivo (obligatorio)').fill('Contiene datos personales');
  await page.getByRole('button', { name: 'Ocultar la reseña' }).click();
  await expect(page.getByText('Reseña oculta.')).toBeVisible();
  expect((await adminState(page)).hidden).toContain('r1');

  await page.goto('/direccion/seguridad');
  await expect(page.getByRole('table', { name: /Eventos de seguridad/ })).toBeVisible();
  await page.getByRole('button', { name: /Más antiguos/ }).click();
  await expect(page.getByRole('button', { name: /Más recientes/ })).toBeEnabled();
  await expectAccessible(page);
  await page
    .getByLabel('Identificador de la cuenta')
    .nth(1)
    .fill('55555555-5555-4555-8555-555555555555');
  await page.getByRole('button', { name: 'Cambiar el rol' }).click();
  await expect(page.getByText(/Rol actualizado/)).toBeVisible();
  expect((await adminState(page)).roleChanges[0]?.role).toBe('teacher');
});

test('Dirección: un docente no ve el panel de la Dirección', async ({ page }) => {
  await login(page, 'docente@unsch.edu.pe', '/direccion');
  await expect(page.getByRole('heading', { name: 'Panel de la Dirección' })).toHaveCount(0);
  await expect(page.getByText(/no tienes permiso|Solo para la Dirección/i).first()).toBeVisible();
});

test('Dirección: sin desplazamiento horizontal a 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await login(page, 'direccion@unsch.edu.pe', '/direccion/seguridad');
  await expect(page.getByRole('heading', { name: 'Seguridad', exact: true })).toBeVisible();
  await expectNoHorizontalScroll(page);
});

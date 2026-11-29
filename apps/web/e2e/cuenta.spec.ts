import { expect, test } from '@playwright/test';
import { appAlert, expectAccessible, expectNoHorizontalScroll, resetGateway } from './helpers';

test.beforeEach(async ({ page }) => resetGateway(page));

test('registro: validación en español asociada a los campos, y cuenta creada con reenvío', async ({
  page,
}) => {
  await page.goto('/registro');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByText('Escribe tu nombre')).toBeVisible();
  await expect(page.getByLabel('Correo electrónico', { exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(page.getByLabel('Nombre completo', { exact: true })).toBeFocused();

  await page.getByLabel('Nombre completo', { exact: true }).fill('Luis Mamani');
  await page.getByLabel('Correo electrónico', { exact: true }).fill('luis@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('corta');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByText('al menos 10 caracteres')).toBeVisible();

  await page.getByLabel('Contraseña', { exact: true }).fill('una-clave-larga-123');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByText('¡Cuenta creada!')).toBeVisible();
  await expect(page.getByText('luis@unsch.edu.pe', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Reenviar el correo de verificación' }).click();
  await expect(page.getByText('te enviamos un nuevo enlace')).toBeVisible();
  await expectAccessible(page);
});

test('registro: un correo ya registrado muestra el mensaje del servidor sin perder lo escrito', async ({
  page,
}) => {
  await page.goto('/registro');
  await page.getByLabel('Nombre completo', { exact: true }).fill('Otra Ana');
  await page.getByLabel('Correo electrónico', { exact: true }).fill('ana@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('una-clave-larga-123');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(appAlert(page)).toContainText('Ya existe una cuenta con ese correo');
  await expect(page.getByLabel('Nombre completo', { exact: true })).toHaveValue('Otra Ana');
});

test('verificación de correo: enlace válido, vencido y ausente', async ({ page }) => {
  await page.goto('/verificar-correo?token=token-valido');
  await expect(page.getByText('¡Correo verificado!')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ingresar a mi cuenta' })).toBeVisible();
  await expectAccessible(page);

  await page.goto('/verificar-correo?token=token-viejo');
  await expect(appAlert(page)).toContainText('venció o ya se usó');
  await expect(
    page.getByRole('button', { name: 'Reenviar el correo de verificación' }),
  ).toBeVisible();

  await page.goto('/verificar-correo');
  await expect(appAlert(page)).toContainText('incompleto');
});

test('inicio de sesión, sesión restaurada al recargar y cierre de sesión', async ({ page }) => {
  await page.goto('/ingresar?next=/cursos');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByText('Escribe un correo válido')).toBeVisible();

  await page.getByLabel('Correo electrónico', { exact: true }).fill('ana@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('mala-clave');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(appAlert(page)).toContainText('Correo o contraseña incorrectos');

  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/cursos$/);
  await expect(page.getByText('Hola,')).toContainText('Ana Quispe');

  // la sesión se restaura con la cookie de refresco (el token no está en el almacenamiento)
  await page.reload();
  await expect(page.getByText('Hola,')).toContainText('Ana Quispe');
  const stored = await page.evaluate(
    () => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }),
  );
  expect(stored).not.toContain('tok-');

  await page.getByRole('button', { name: 'Salir' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Ingresar' }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('Hola,')).toHaveCount(0);
});

test('inicio de sesión: el parámetro next solo admite rutas internas', async ({ page }) => {
  await page.goto('/ingresar?next=//evil.example/robar');
  await page.getByLabel('Correo electrónico', { exact: true }).fill('ana@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/127\.0\.0\.1:3100\/$/);
});

test('inicio de sesión: cuenta bloqueada muestra cuánto esperar', async ({ page }) => {
  await page.goto('/ingresar');
  for (let i = 0; i < 4; i++) {
    await page.getByLabel('Correo electrónico', { exact: true }).fill('ana@unsch.edu.pe');
    await page.getByLabel('Contraseña', { exact: true }).fill('mala-clave');
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(appAlert(page)).toBeVisible();
  }
  await expect(appAlert(page)).toContainText('bloqueada');
  await expect(appAlert(page)).toContainText('15 minutos');
});

test('recuperación: aviso uniforme y restablecimiento con validaciones', async ({ page }) => {
  await page.goto('/recuperar');
  await expectAccessible(page);
  await page.getByLabel('Correo electrónico', { exact: true }).fill('cualquiera@unsch.edu.pe');
  await page.getByRole('button', { name: 'Enviarme el enlace' }).click();
  await expect(page.getByText('Si hay una cuenta con ese correo')).toBeVisible();

  await page.goto('/restablecer?token=token-reset');
  await expectAccessible(page);
  await page.getByLabel('Contraseña nueva', { exact: true }).fill('corta');
  await page.getByLabel('Repite la contraseña', { exact: true }).fill('otra');
  await page.getByRole('button', { name: 'Guardar la contraseña' }).click();
  await expect(page.getByText('al menos 10 caracteres')).toBeVisible();
  await expect(page.getByText('Las contraseñas no coinciden')).toBeVisible();
  await page.getByLabel('Contraseña nueva', { exact: true }).fill('una-clave-larga-123');
  await page.getByLabel('Repite la contraseña', { exact: true }).fill('una-clave-larga-123');
  await page.getByRole('button', { name: 'Guardar la contraseña' }).click();
  await expect(page.getByText('Contraseña actualizada.')).toBeVisible();

  await page.goto('/restablecer?token=viejo');
  await page.getByLabel('Contraseña nueva', { exact: true }).fill('una-clave-larga-123');
  await page.getByLabel('Repite la contraseña', { exact: true }).fill('una-clave-larga-123');
  await page.getByRole('button', { name: 'Guardar la contraseña' }).click();
  await expect(appAlert(page)).toContainText('venció');
});

test('certificados: código válido, inexistente y formato inválido', async ({ page }) => {
  await page.goto('/verificar');
  await expectAccessible(page);
  await page.getByLabel('Código del certificado', { exact: true }).fill('basura');
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(page.getByText('no tiene el formato correcto')).toBeVisible();

  await page.getByLabel('Código del certificado', { exact: true }).fill(' eis abcd-efgh jklm ');
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(page).toHaveURL(/\/verificar\/EIS-ABCD-EFGH-JKLM$/);
  await expect(page.getByRole('heading', { name: 'Certificado auténtico' })).toBeVisible();
  await expect(page.getByText('Ana Quispe Huamán')).toBeVisible();
  await expect(page.getByText('Introducción a SQL')).toBeVisible();
  await expectAccessible(page);

  await page.goto('/verificar/EIS-AAAA-AAAA-AAAA');
  await expect(page.getByText('No se pudo verificar este certificado')).toBeVisible();
  // un `%` mal formado se rechaza con 400, nunca con un error del servidor (5xx)
  expect((await page.request.get('/verificar/%E0%A4%A')).status()).toBe(400);
  await page.goto('/verificar/%27%3Cscript%3E');
  await expect(page.getByText('No se pudo verificar este certificado')).toBeVisible();
});

test('todas las páginas de cuenta caben en 360 px', async ({ page }) => {
  for (const path of [
    '/',
    '/cursos',
    '/cursos/curso-1',
    '/registro',
    '/ingresar',
    '/recuperar',
    '/verificar',
  ]) {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(path);
    await expectNoHorizontalScroll(page);
  }
});

import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  GATEWAY,
  appAlert,
  expectAccessible,
  expectNoHorizontalScroll,
  resetGateway,
} from './helpers';

// Los 6 flujos E2E de la propuesta (§3.11.1): registro y login; compra con tarjeta de prueba; curso gratuito y retomar
// clase; asistente con cita; certificado y verificación; límite de sesiones. Contra el gateway simulado (DA-010).

test.beforeEach(async ({ page }) => resetGateway(page));

async function login(page: Page, next = '/') {
  await page.goto(`/ingresar?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill('ana@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByText('Hola,')).toBeVisible();
}
const state = async (page: Page) =>
  (await page.request.get(`${GATEWAY}/__control/state`)).json() as Promise<{
    charges: number;
    heartbeats: Array<{ lessonId: string; positionSeconds: number }>;
    enrollments: number;
  }>;

test('flujo 1: registro y login', async ({ page }) => {
  await page.goto('/registro');
  await page.getByLabel('Nombre completo', { exact: true }).fill('Luis Mamani');
  await page.getByLabel('Correo electrónico', { exact: true }).fill('luis@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('una-clave-larga-123');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByText('¡Cuenta creada!')).toBeVisible();
  await page.goto('/verificar-correo?token=token-valido');
  await expect(page.getByText('¡Correo verificado!')).toBeVisible();
  await page.getByRole('link', { name: 'Ingresar a mi cuenta' }).click();
  await page.getByLabel('Correo electrónico', { exact: true }).fill('luis@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('una-clave-larga-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByText('Hola,')).toContainText('Luis Mamani');
});

test('flujo 2: compra con tarjeta de prueba (cupón, doble clic, rechazo, pendiente)', async ({
  page,
}) => {
  // sin sesión, el checkout lleva al ingreso y regresa
  await page.goto('/comprar/curso-1');
  await expect(page).toHaveURL(/\/ingresar\?next=%2Fcomprar%2Fcurso-1/);
  await page.getByLabel('Correo electrónico', { exact: true }).fill('ana@unsch.edu.pe');
  await page.getByLabel('Contraseña', { exact: true }).fill('clave-segura-123');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/comprar\/curso-1$/);
  await expect(page.getByRole('heading', { name: 'Comprar el curso' })).toBeVisible();
  await expectAccessible(page);

  // cupón inválido y válido
  await page.getByLabel('Cupón de descuento (opcional)', { exact: true }).fill('NOEXISTE');
  await page.getByRole('button', { name: 'Aplicar cupón' }).click();
  await expect(appAlert(page)).toContainText('El cupón no existe');
  await page.getByLabel('Cupón de descuento (opcional)', { exact: true }).fill('verano25');
  await page.getByRole('button', { name: 'Aplicar cupón' }).click();
  await expect(page.getByText('Cupón aplicado: 25 % de descuento.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pagar S/ 44.25' })).toBeVisible(); // S/ 59.00 − 25 %

  // doble clic: dos envíos, un solo cobro (misma clave de idempotencia)
  await page.getByRole('button', { name: /^Pagar/ }).dblclick();
  await expect(page.getByText('¡Compra confirmada!')).toBeVisible();
  expect((await state(page)).charges).toBe(1);

  // aparece en el historial
  await page.goto('/mis-compras');
  await expect(page.getByRole('cell', { name: 'Pagado' })).toBeVisible();
  // se muestra el título del curso, no su slug
  await expect(page.getByRole('link', { name: 'Introducción a SQL', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'curso-1', exact: true })).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'VERANO25' })).toBeVisible();
  await expectAccessible(page);

  // pago rechazado: se explica y se reintenta con otra tarjeta
  await page.goto('/comprar/curso-2');
  await page.getByLabel(/4000 0000 0000 0002/).check();
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(appAlert(page)).toContainText('Fondos insuficientes');
  await page.getByRole('button', { name: 'Intentar con otra tarjeta' }).click();
  await page.getByLabel(/4111 1111 1111 1111/).check();
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page.getByText('¡Compra confirmada!')).toBeVisible();

  // pago pendiente: la pantalla se actualiza sola
  await page.goto('/comprar/curso-4');
  await page.getByLabel(/4000 0000 0000 0036/).check();
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page.getByText('Estamos confirmando tu pago.')).toBeVisible();
  await expect(page.getByText('¡Compra confirmada!')).toBeVisible({ timeout: 15_000 });

  // ya inscrito
  await page.goto('/comprar/curso-1');
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await expect(page.getByText('Ya estás inscrito en este curso')).toBeVisible();
});

test('flujo 3: curso gratuito y retomar la clase donde quedé', async ({ page }) => {
  await login(page, '/comprar/curso-3');
  await expect(page.getByRole('heading', { name: 'Inscripción gratuita' })).toBeVisible();
  await page.getByRole('button', { name: 'Inscribirme gratis' }).click();
  await expect(page.getByText('¡Listo, estás inscrito!')).toBeVisible();

  await page.goto('/mis-cursos');
  await expect(page.getByText(/Gratuito: cierra el/)).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  await expectAccessible(page);

  await page.getByRole('link', { name: 'Empezar' }).click();
  await expect(page).toHaveURL(/\/aprender\/curso-3/);
  await expect(page.getByTestId('player')).toBeVisible();
  await expectAccessible(page);

  // clase 2 (10 min): el estudiante ve hasta el minuto 05:00 y pausa; se guarda la posición
  await page.getByRole('button', { name: /Instalación/ }).click();
  await expect(page).toHaveURL(/clase=l2/);
  await page.getByTestId('player').evaluate((v: HTMLVideoElement) => {
    v.currentTime = 300;
    v.dispatchEvent(new Event('pause'));
  });
  await expect.poll(async () => (await state(page)).heartbeats.at(-1)?.positionSeconds).toBe(300);

  // al volver, retoma en el mismo punto
  await page.reload();
  await expect(page.getByTestId('player')).toBeVisible();
  await expect
    .poll(() =>
      page.getByTestId('player').evaluate((v: HTMLVideoElement) => Math.round(v.currentTime)),
    )
    .toBe(300);

  // completar la primera clase (≥ 90 % de 02:05) la marca y sube el avance del curso
  await page.getByRole('button', { name: /Bienvenida/ }).click();
  await expect(page).toHaveURL(/clase=l1/);
  await page.getByTestId('player').evaluate((v: HTMLVideoElement) => {
    v.currentTime = 120;
    v.dispatchEvent(new Event('pause'));
  });
  await expect(page.getByText('33 % del curso completado')).toBeVisible();
  await expect(page.getByText('Completada: Bienvenida')).toBeAttached();
});

test('flujo 3b (spec 015): una clase sin video se marca vista y cuenta en el avance', async ({
  page,
}) => {
  await page.request.get(`${GATEWAY}/__control/playback?lesson=l2&video=none`);
  await login(page, '/comprar/curso-3');
  await page.getByRole('button', { name: 'Inscribirme gratis' }).click();
  await expect(page.getByText('¡Listo, estás inscrito!')).toBeVisible();
  await page.goto('/aprender/curso-3?clase=l2');
  await expect(page.getByText('Esta clase aún no tiene video')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Marcar como vista' }).click();
  await expect(page.getByText('Ya marcaste esta clase como vista.')).toBeVisible();
  await expect(page.getByText('Completada: Instalación')).toBeAttached();
  const admin = (await (await page.request.get(`${GATEWAY}/__control/admin-state`)).json()) as {
    manualCompletions: string[];
  };
  expect(admin.manualCompletions).toEqual(['l2']);
  // una clase con video no ofrece el botón
  await page.getByRole('button', { name: /Bienvenida/ }).click();
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Marcar como vista' })).toHaveCount(0);
});

test('flujo 4: el asistente responde con una cita que mueve el video', async ({ page }) => {
  await login(page, '/comprar/curso-3');
  await page.getByRole('button', { name: 'Inscribirme gratis' }).click();
  await expect(page.getByText('¡Listo, estás inscrito!')).toBeVisible();
  await page.goto('/aprender/curso-3?clase=l1');
  await expect(page.getByTestId('player')).toBeVisible();

  const toggle = page.getByRole('button', { name: /asistente/i }).first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(
    page
      .getByRole('region', { name: 'Asistente de la clase' })
      .or(page.getByRole('dialog', { name: 'Asistente de la clase' })),
  ).toBeVisible();

  await page.getByLabel('Tu pregunta').fill('¿Qué se instala primero?');
  await page.getByRole('button', { name: 'Enviar' }).click();
  // el texto llega en streaming (antes de que termine la respuesta)
  await expect(page.getByText('Según la clase,')).toBeVisible();
  const cite = page.getByRole('button', { name: 'Ir al minuto 02:05 del video' }).first();
  await expect(cite).toBeVisible();
  await expectAccessible(page);
  await cite.click();
  await expect
    .poll(() =>
      page.getByTestId('player').evaluate((v: HTMLVideoElement) => Math.round(v.currentTime)),
    )
    .toBe(125);

  // un tema no tratado
  await page.getByLabel('Tu pregunta').fill('receta de ceviche');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByText('Ese tema no se trató en esta clase.')).toBeVisible();

  // el proveedor de IA falla: aviso, y la clase sigue
  await page.getByLabel('Tu pregunta').fill('pregunta caida');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(appAlert(page)).toContainText('El asistente no está disponible por ahora');
  await expect(page.getByTestId('player')).toBeVisible();

  // límite de mensajes
  await page.getByLabel('Tu pregunta').fill('una más');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByText('Llegaste al límite de 20 mensajes por hora.')).toBeVisible();
});

test('asistente en pantalla pequeña: hoja inferior con Escape para cerrar', async ({ page }) => {
  test.skip(test.info().project.name !== 'movil-360', 'Solo aplica al ancho móvil');
  await login(page, '/comprar/curso-3');
  await page.getByRole('button', { name: 'Inscribirme gratis' }).click();
  await expect(page.getByText('¡Listo, estás inscrito!')).toBeVisible();
  await page.goto('/aprender/curso-3?clase=l1');
  await page.getByRole('button', { name: 'Preguntar al asistente' }).click();
  const sheet = page.getByRole('dialog', { name: 'Asistente de la clase' });
  await expect(sheet).toBeVisible();
  await expect(page.getByLabel('Tu pregunta')).toBeFocused();
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: /asistente/i }).first()).toBeFocused();
});

test('flujo 5: certificado, descarga y verificación pública', async ({ page }) => {
  await page.request.get(`${GATEWAY}/__control/issue-certificate`);
  await login(page, '/mis-certificados');
  await expect(page.getByRole('heading', { name: 'Mis certificados' })).toBeVisible();
  await expect(page.getByText('EIS-ABCD-EFGH-JKLM')).toBeVisible();
  await expectAccessible(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Descargar PDF/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('certificado-EIS-ABCD-EFGH-JKLM.pdf');
  await page.getByRole('link', { name: 'Página de verificación' }).click();
  await expect(page.getByRole('heading', { name: 'Certificado auténtico' })).toBeVisible();
  await expect(page.getByText('Ana Quispe Huamán')).toBeVisible();
});

test('flujo 6: el tercer dispositivo cierra la sesión más antigua y se explica', async ({
  browser,
  baseURL,
}) => {
  const open = async (b: Browser) => {
    const ctx = await b.newContext({
      baseURL: baseURL ?? 'http://127.0.0.1:3100',
      locale: 'es-PE',
    });
    const page = await ctx.newPage();
    await login(page);
    return { ctx, page };
  };
  const a = await open(browser);
  const b = await open(browser);
  await expect(b.page.getByText('Cerramos tu sesión más antigua')).toHaveCount(0);
  const c = await open(browser);
  // el tercero ve qué sesión se cerró
  await expect(c.page.getByText('Cerramos tu sesión más antigua')).toBeVisible();
  await expect(c.page.getByText(/Solo se permiten 2 dispositivos/)).toBeVisible();
  await expectAccessible(c.page);
  // el primero, al volver, es llevado a ingresar con el motivo
  await a.page.goto('/mis-cursos');
  await expect(a.page).toHaveURL(/\/ingresar/);
  await expect(
    a.page.getByText('Tu sesión se cerró porque iniciaste sesión en otro dispositivo'),
  ).toBeVisible();
  await Promise.all([a.ctx.close(), b.ctx.close(), c.ctx.close()]);
});

test('mis cursos vacío y páginas autenticadas caben en 360 px', async ({ page }) => {
  await login(page);
  await page.goto('/mis-cursos');
  await expect(page.getByText('Todavía no tienes cursos.')).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  for (const p of ['/mis-cursos', '/mis-compras', '/mis-certificados', '/comprar/curso-1']) {
    await page.goto(p);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoHorizontalScroll(page);
  }
});

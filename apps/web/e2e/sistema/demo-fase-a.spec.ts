import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// Spec 017 (US6, T082, SC-007): verifica la fase A de datos demo en la pila local, después de correr
// `scripts/demo/fase-a-docentes.mjs`. Mismas variables de entorno que el script (sin valores aquí):
//   DEMO_TEACHER_{1,2,3}_NAME, DEMO_TEACHER_{1,2,3}_EMAIL, DEMO_TEACHER_PASSWORD, DEMO_OLD_TEACHER_NAME
// La Dirección (para la segunda ejecución del script) se lee de .env, como en el script.

const env = (k: string) => process.env[k] ?? '';
const NEEDED = [
  'DEMO_TEACHER_PASSWORD',
  'DEMO_OLD_TEACHER_NAME',
  ...[1, 2, 3].flatMap((n) => [`DEMO_TEACHER_${n}_NAME`, `DEMO_TEACHER_${n}_EMAIL`]),
];
test.skip(
  NEEDED.some((k) => !env(k)),
  `Faltan variables: ${NEEDED.filter((k) => !env(k)).join(', ')}`,
);

const ROOT = resolve(__dirname, '../../../..');
const OLD = env('DEMO_OLD_TEACHER_NAME');
const TEACHERS = [1, 2, 3].map((n) => ({
  name: env(`DEMO_TEACHER_${n}_NAME`),
  email: env(`DEMO_TEACHER_${n}_EMAIL`),
}));

interface PublicCourse {
  slug: string;
  title: string;
  teacher: { name: string };
}

async function publicCourses(page: Page): Promise<PublicCourse[]> {
  const res = await page.request.get('/api/catalog/courses');
  expect(res.status()).toBe(200);
  return ((await res.json()) as { items: PublicCourse[] }).items;
}

async function login(page: Page, email: string, next: string) {
  await page.goto(`/ingresar?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(env('DEMO_TEACHER_PASSWORD'));
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/ingresar'));
}

const bodyText = (page: Page) => page.locator('body').innerText();

test('el catálogo muestra exactamente 3 cursos, cada uno con su docente', async ({ page }) => {
  const courses = await publicCourses(page);
  expect(courses).toHaveLength(3);
  expect(new Set(courses.map((c) => c.teacher.name))).toEqual(new Set(TEACHERS.map((t) => t.name)));

  await page.goto('/cursos');
  for (const c of courses) await expect(page.getByText(c.title).first()).toBeVisible();
  expect(await bodyText(page)).not.toContain(OLD);
});

test('la docente anterior no aparece en los detalles ni en las clases con el asistente', async ({
  browser,
  page,
}) => {
  const courses = await publicCourses(page);
  for (const c of courses) {
    await page.goto(`/cursos/${c.slug}`);
    await expect(page.getByText(c.teacher.name).first()).toBeVisible();
    expect(await bodyText(page)).not.toContain(OLD);

    // La clase, con el panel del asistente, vista por la docente dueña del curso
    const owner = TEACHERS.find((t) => t.name === c.teacher.name)!;
    const ctx = await browser.newContext();
    const learn = await ctx.newPage();
    await login(learn, owner.email, `/aprender/${c.slug}`);
    await expect(learn.getByTestId('player')).toBeVisible();
    const toggle = learn.getByRole('button', { name: /asistente/i }).first();
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    await expect(learn.getByRole('region', { name: 'Asistente de la clase' })).toBeVisible();
    expect(await bodyText(learn)).not.toContain(OLD);
    await ctx.close();
  }
});

test('no quedan certificados con el nombre de la docente anterior', async ({ page }) => {
  const lit = `'${OLD.replaceAll("'", "''")}'`;
  const psql = (sql: string) =>
    execFileSync(
      'docker',
      [
        'exec',
        '-i',
        'eis-unsch-postgres-1',
        'sh',
        '-c',
        'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At',
      ],
      { input: sql, encoding: 'utf8' },
    ).trim();

  expect(psql(`SELECT count(*) FROM certificate.certificates WHERE teacher_name = ${lit};`)).toBe(
    '0',
  );
  const codes = psql('SELECT code FROM certificate.certificates ORDER BY issued_at DESC LIMIT 10;')
    .split('\n')
    .filter(Boolean);
  for (const code of codes) {
    await page.goto(`/verificar/${code}`);
    expect(await bodyText(page)).not.toContain(OLD);
  }
});

test('una segunda ejecución del script no cambia nada', () => {
  const out = execFileSync('node', ['scripts/demo/fase-a-docentes.mjs'], {
    cwd: ROOT,
    env: process.env,
    encoding: 'utf8',
  });
  expect(out).toContain('Sin cambios');
});

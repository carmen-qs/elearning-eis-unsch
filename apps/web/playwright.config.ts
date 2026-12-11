import { defineConfig, devices } from '@playwright/test';

const WEB_PORT = 3100;
const GATEWAY_PORT = 8099;

// E2E hermético (DA-007): la web real (build de producción) contra un gateway simulado.
export default defineConfig({
  testDir: './e2e',
  // El e2e de sistema (spec 015) va contra la pila local real: `pnpm e2e:sistema`.
  testIgnore: ['sistema/**'],
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, locale: 'es-PE', trace: 'retain-on-failure' },
  projects: [
    { name: 'escritorio', use: { ...devices['Desktop Chrome'] } },
    { name: 'movil-360', use: { ...devices['Pixel 5'], viewport: { width: 360, height: 740 } } },
  ],
  webServer: [
    {
      command: 'node e2e/fake-gateway.mjs',
      url: `http://127.0.0.1:${GATEWAY_PORT}/__control/reset`,
      reuseExistingServer: !process.env['CI'],
      env: { FAKE_GATEWAY_PORT: String(GATEWAY_PORT) },
    },
    {
      command: `pnpm build && pnpm exec next start -p ${WEB_PORT} -H 127.0.0.1`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer: !process.env['CI'],
      timeout: 240_000,
      env: {
        GATEWAY_URL: `http://127.0.0.1:${GATEWAY_PORT}`,
        GATEWAY_INTERNAL_URL: `http://127.0.0.1:${GATEWAY_PORT}`,
      },
    },
  ],
});

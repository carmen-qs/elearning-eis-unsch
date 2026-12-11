import { defineConfig, devices } from '@playwright/test';

// Spec 015 (US4): e2e de sistema contra la pila local real (nginx, servicios, Postgres, Redis y MinIO), no contra el
// gateway simulado. No corre en `pnpm e2e` ni en CI: `pnpm e2e:sistema` con la pila levantada (README de web).
export default defineConfig({
  testDir: './e2e/sistema',
  timeout: 240_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env['SISTEMA_URL'] ?? 'http://localhost:8080',
    locale: 'es-PE',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
});

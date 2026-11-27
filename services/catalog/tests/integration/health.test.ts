import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

describe('GET /health', () => {
  it('200 con PostgreSQL y Redis disponibles', async () => {
    h = await startHarness();
    const res = await request(h.app).get('/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', service: 'catalog' });
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('503 con Retry-After si Redis no responde', async () => {
    h = await startHarness();
    await h.stopRedis();
    const res = await request(h.app).get('/health').expect(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('503 con Retry-After si PostgreSQL no responde', async () => {
    h = await startHarness();
    await h.stopDatabase();
    const res = await request(h.app).get('/health').expect(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});

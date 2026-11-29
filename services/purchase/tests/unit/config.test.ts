import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/infrastructure/config.js';

const base = {
  DATABASE_URL: 'postgresql://u:secreto@h/db',
  AUTH_JWKS_URL: 'http://auth/jwks',
  CATALOG_BASE_URL: 'http://catalog:3002/',
};

describe('loadConfig', () => {
  it('aplica valores por defecto y recorta la barra final', () => {
    const c = loadConfig(base);
    expect(c.port).toBe(3003);
    expect(c.gateway).toBe('fake');
    expect(c.catalogBaseUrl).toBe('http://catalog:3002');
    expect(c.rateLimit).toBe(10);
  });
  it('culqi exige llave y secreto de webhook, sin revelar valores', () => {
    expect(() => loadConfig({ ...base, PAYMENT_GATEWAY: 'culqi' })).toThrow(/CULQI_SECRET_KEY/);
    try {
      loadConfig({ ...base, PAYMENT_GATEWAY: 'culqi' });
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as Error).message).not.toContain('secreto');
    }
    expect(
      loadConfig({
        ...base,
        PAYMENT_GATEWAY: 'culqi',
        CULQI_SECRET_KEY: 'k',
        PAYMENT_WEBHOOK_SECRET: 's',
      }).gateway,
    ).toBe('culqi');
  });
  it('la pasarela falsa no se admite en producción sin permiso explícito', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/ALLOW_FAKE_GATEWAY/);
    expect(
      loadConfig({ ...base, NODE_ENV: 'production', ALLOW_FAKE_GATEWAY: 'true' }).gateway,
    ).toBe('fake');
  });
  it('rechaza variables obligatorias ausentes', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });
});

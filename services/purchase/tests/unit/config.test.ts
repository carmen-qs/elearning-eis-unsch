import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/infrastructure/config.js';

const base = {
  DATABASE_URL: 'postgresql://u:secreto@h/db',
  AUTH_JWKS_URL: 'http://auth/jwks',
  CATALOG_BASE_URL: 'http://catalog:3002/',
};

const culqiKeys = {
  PAYMENT_GATEWAY: 'culqi',
  CULQI_PUBLIC_KEY: 'pk_test_abc123',
  CULQI_SECRET_KEY: 'sk_test_abc123',
};

describe('loadConfig', () => {
  it('aplica valores por defecto y recorta la barra final', () => {
    const c = loadConfig(base);
    expect(c.port).toBe(3003);
    expect(c.gateway).toBe('fake');
    expect(c.catalogBaseUrl).toBe('http://catalog:3002');
    expect(c.rateLimit).toBe(10);
  });
  it('culqi exige las dos llaves, sin revelar valores ni pedir secreto de webhook', () => {
    expect(() => loadConfig({ ...base, PAYMENT_GATEWAY: 'culqi' })).toThrow(/CULQI_SECRET_KEY/);
    expect(() =>
      loadConfig({ ...base, PAYMENT_GATEWAY: 'culqi', CULQI_SECRET_KEY: 'sk_test_abc123' }),
    ).toThrow(/CULQI_PUBLIC_KEY/);
    try {
      loadConfig({ ...base, PAYMENT_GATEWAY: 'culqi', CULQI_SECRET_KEY: 'sk_test_VALOR-SECRETO' });
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as Error).message).not.toContain('VALOR-SECRETO');
    }
    const c = loadConfig({ ...base, ...culqiKeys });
    expect(c.gateway).toBe('culqi');
    expect(c.culqi.publicKey).toBe('pk_test_abc123');
    expect(c.webhookSecret).toBe('');
  });
  it('culqi valida prefijos y que las llaves sean del mismo entorno', () => {
    const bad = (extra: Record<string, string>, key: string) => {
      try {
        loadConfig({ ...base, ...culqiKeys, ...extra });
        throw new Error('debía fallar');
      } catch (e) {
        expect(e).toBeInstanceOf(ConfigError);
        expect((e as Error).message).toContain(key);
        expect((e as Error).message).not.toContain('sk_');
        expect((e as Error).message).not.toContain('pk_');
      }
    };
    bad({ CULQI_SECRET_KEY: 'otra_cosa' }, 'CULQI_SECRET_KEY');
    bad({ CULQI_PUBLIC_KEY: 'otra_cosa' }, 'CULQI_PUBLIC_KEY');
    bad({ CULQI_PUBLIC_KEY: 'pk_live_abc123' }, 'CULQI_PUBLIC_KEY'); // mezcla test y live
  });
  it('una llave live solo se admite con NODE_ENV=production', () => {
    const live = { CULQI_PUBLIC_KEY: 'pk_live_abc123', CULQI_SECRET_KEY: 'sk_live_abc123' };
    expect(() => loadConfig({ ...base, PAYMENT_GATEWAY: 'culqi', ...live })).toThrow(
      /CULQI_SECRET_KEY/,
    );
    expect(
      loadConfig({ ...base, PAYMENT_GATEWAY: 'culqi', NODE_ENV: 'production', ...live }).gateway,
    ).toBe('culqi');
    // Con llaves de prueba, producción (los contenedores) sigue siendo válida.
    expect(loadConfig({ ...base, ...culqiKeys, NODE_ENV: 'production' }).gateway).toBe('culqi');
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

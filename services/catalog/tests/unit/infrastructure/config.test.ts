import { describe, expect, it } from 'vitest';
import { ConfigError, jitteredTtlSeconds, loadConfig } from '../../../src/infrastructure/config.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:6432/eis',
  REDIS_URL: 'redis://localhost:6379',
  AUTH_JWKS_URL: 'http://localhost:3001/.well-known/jwks.json',
};

describe('loadConfig', () => {
  it('carga una configuración mínima con valores por defecto', () => {
    const c = loadConfig(base);
    expect(c.port).toBe(3002);
    expect(c.databaseUrl).toBe(base.DATABASE_URL);
    expect(c.databaseReplicaUrl).toBeUndefined();
    expect(c.cacheTtlSeconds).toBe(300);
    expect(c.edge).toEqual({ maxAge: 30, sMaxAge: 60, swr: 120 });
    expect(c.cdn).toEqual({ purger: 'log', mode: 'url' });
    expect(c.publicBaseUrl).toBe('http://localhost:8080');
    expect(c.enrollmentChecker).toBe('redis');
  });

  it.each(['DATABASE_URL', 'AUTH_JWKS_URL'])('%s es obligatoria', (key) => {
    const env: Record<string, string | undefined> = { ...base };
    delete env[key];
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow(new RegExp(key));
  });

  it('los mensajes de error nunca incluyen valores', () => {
    try {
      loadConfig({ ...base, CACHE_TTL_SECONDS: 'secreto-xyz' });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toMatch(/CACHE_TTL_SECONDS/);
      expect((e as Error).message).not.toMatch(/secreto-xyz/);
    }
  });

  it('CACHE_TTL_SECONDS no puede superar 300 s (SC-004) ni ser cero o negativo', () => {
    expect(loadConfig({ ...base, CACHE_TTL_SECONDS: '240' }).cacheTtlSeconds).toBe(240);
    for (const v of ['301', '0', '-5']) {
      expect(() => loadConfig({ ...base, CACHE_TTL_SECONDS: v }), v).toThrow(/CACHE_TTL_SECONDS/);
    }
  });

  it('CDN_PURGE_MODE acepta url|tag y rechaza otros valores', () => {
    expect(loadConfig({ ...base, CDN_PURGE_MODE: 'tag' }).cdn.mode).toBe('tag');
    expect(() => loadConfig({ ...base, CDN_PURGE_MODE: 'all' })).toThrow(/CDN_PURGE_MODE/);
  });

  it('CDN_PURGER acepta log|noop; cloudflare queda fuera de esta versión', () => {
    expect(loadConfig({ ...base, CDN_PURGER: 'noop' }).cdn.purger).toBe('noop');
    expect(() => loadConfig({ ...base, CDN_PURGER: 'cloudflare' })).toThrow(/CDN_PURGER/);
  });

  it('las variables vacías equivalen a no definidas', () => {
    const c = loadConfig({ ...base, DATABASE_REPLICA_URL: '', CDN_PURGER: '', EDGE_SWR: '' });
    expect(c.databaseReplicaUrl).toBeUndefined();
    expect(c.cdn.purger).toBe('log');
    expect(c.edge.swr).toBe(120);
  });

  it('ENROLLMENT_CHECKER acepta projected', () => {
    expect(loadConfig({ ...base, ENROLLMENT_CHECKER: 'projected' }).enrollmentChecker).toBe(
      'projected',
    );
  });

  it('ENROLLMENT_CHECKER=fake en producción exige ALLOW_FAKE_ENROLLMENTS=true', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      PUBLIC_BASE_URL: 'https://eis.unsch.edu.pe',
      ENROLLMENT_CHECKER: 'fake',
    };
    expect(() => loadConfig(prod)).toThrow(/ALLOW_FAKE_ENROLLMENTS/);
    expect(loadConfig({ ...prod, ALLOW_FAKE_ENROLLMENTS: 'true' }).enrollmentChecker).toBe('fake');
    // fuera de producción no se exige
    expect(loadConfig({ ...base, ENROLLMENT_CHECKER: 'fake' }).enrollmentChecker).toBe('fake');
  });

  it('en producción PUBLIC_BASE_URL es obligatoria (las URLs de purga no pueden ser localhost)', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/PUBLIC_BASE_URL/);
    expect(
      loadConfig({ ...base, NODE_ENV: 'production', PUBLIC_BASE_URL: 'https://eis.unsch.edu.pe/' })
        .publicBaseUrl,
    ).toBe('https://eis.unsch.edu.pe');
  });
});

describe('jitteredTtlSeconds', () => {
  it('con TTL de 300 s queda entre 240 y 300 s (jitter hacia abajo)', () => {
    expect(jitteredTtlSeconds(300, () => 0)).toBe(300);
    expect(jitteredTtlSeconds(300, () => 0.999999)).toBeGreaterThanOrEqual(240);
    for (let i = 0; i < 500; i++) {
      const ttl = jitteredTtlSeconds(300);
      expect(ttl).toBeGreaterThanOrEqual(240);
      expect(ttl).toBeLessThanOrEqual(300);
      expect(Number.isInteger(ttl)).toBe(true);
    }
  });

  it('nunca devuelve menos de 1 s', () => {
    expect(jitteredTtlSeconds(1, () => 0.99)).toBeGreaterThanOrEqual(1);
  });
});

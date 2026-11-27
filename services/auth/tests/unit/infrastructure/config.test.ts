import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../../src/infrastructure/config.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:6432/eis',
  REDIS_URL: 'redis://localhost:6379',
};

describe('loadConfig', () => {
  it('carga una configuración mínima con valores por defecto', () => {
    const c = loadConfig(base);
    expect(c.port).toBe(3001);
    expect(c.databaseUrl).toBe(base.DATABASE_URL);
    expect(c.directUrl).toBeUndefined();
    expect(c.cookieSecure).toBe(true);
    expect(c.webBaseUrl).toBe('http://localhost:3000');
    expect(c.argon2).toEqual({
      memoryKib: 19456,
      timeCost: 2,
      parallelism: 1,
      maxConcurrency: 4,
      maxQueue: 200,
    });
  });

  it('TRUSTED_PROXY_HOPS: por defecto 1, acepta 0 a 5 y rechaza valores inválidos', () => {
    expect(loadConfig(base).trustedProxyHops).toBe(1);
    expect(loadConfig({ ...base, TRUSTED_PROXY_HOPS: '0' }).trustedProxyHops).toBe(0);
    expect(loadConfig({ ...base, TRUSTED_PROXY_HOPS: '2' }).trustedProxyHops).toBe(2);
    expect(() => loadConfig({ ...base, TRUSTED_PROXY_HOPS: '-1' })).toThrow(/TRUSTED_PROXY_HOPS/);
    expect(() => loadConfig({ ...base, TRUSTED_PROXY_HOPS: '9' })).toThrow(/TRUSTED_PROXY_HOPS/);
    expect(() => loadConfig({ ...base, TRUSTED_PROXY_HOPS: 'todos' })).toThrow(
      /TRUSTED_PROXY_HOPS/,
    );
  });

  it('trata DATABASE_REPLICA_URL vacía como ausente', () => {
    expect(loadConfig({ ...base, DATABASE_REPLICA_URL: '' }).databaseReplicaUrl).toBeUndefined();
    expect(loadConfig({ ...base, DATABASE_REPLICA_URL: 'postgresql://r' }).databaseReplicaUrl).toBe(
      'postgresql://r',
    );
  });

  it('convierte \\n literales de las claves PEM en saltos de línea', () => {
    const c = loadConfig({
      ...base,
      JWT_PRIVATE_KEY: 'A\\nB',
      JWT_PUBLIC_KEY: 'C\\nD',
      JWT_KEY_ID: 'k1',
    });
    expect(c.jwt).toEqual({ privateKey: 'A\nB', publicKey: 'C\nD', keyId: 'k1' });
  });

  it('jwt es undefined si no hay claves configuradas', () => {
    expect(loadConfig(base).jwt).toBeUndefined();
  });

  it('interpreta COOKIE_SECURE=false', () => {
    expect(loadConfig({ ...base, COOKIE_SECURE: 'false' }).cookieSecure).toBe(false);
  });

  it('lee los parámetros numéricos de argon2', () => {
    const c = loadConfig({ ...base, ARGON2_MAX_QUEUE: '10', ARGON2_MAX_CONCURRENCY: '2' });
    expect(c.argon2.maxQueue).toBe(10);
    expect(c.argon2.maxConcurrency).toBe(2);
  });

  it('agrupa el seed de Dirección solo si están las tres variables', () => {
    expect(loadConfig(base).seedDirector).toBeUndefined();
    expect(
      loadConfig({
        ...base,
        SEED_DIRECTOR_NAME: 'Dir',
        SEED_DIRECTOR_EMAIL: 'd@x.pe',
        SEED_DIRECTOR_PASSWORD: '1234567890',
      }).seedDirector,
    ).toEqual({ name: 'Dir', email: 'd@x.pe', password: '1234567890' });
  });

  it('falla con ConfigError e indica qué variable falta o es inválida', () => {
    expect(() => loadConfig({ REDIS_URL: base.REDIS_URL })).toThrow(ConfigError);
    expect(() => loadConfig({ REDIS_URL: base.REDIS_URL })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...base, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('no incluye valores secretos en el mensaje de error', () => {
    try {
      loadConfig({ ...base, PORT: 'abc', SEED_DIRECTOR_PASSWORD: 'super-secreta-123' });
    } catch (e) {
      expect(String(e)).not.toContain('super-secreta-123');
    }
  });

  it('en producción exige PUBLIC_WEB_URL (los enlaces de los correos no pueden apuntar a localhost)', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/PUBLIC_WEB_URL/);
    const c = loadConfig({
      ...base,
      NODE_ENV: 'production',
      PUBLIC_WEB_URL: 'https://eis.unsch.edu.pe/',
    });
    expect(c.webBaseUrl).toBe('https://eis.unsch.edu.pe');
    expect(loadConfig({ ...base, NODE_ENV: 'development' }).webBaseUrl).toBe(
      'http://localhost:3000',
    );
  });

  it('rotación de claves JWT: la clave pública anterior requiere su kid y viceversa', () => {
    const pub = '-----BEGIN PUBLIC KEY-----\\nabc\\n-----END PUBLIC KEY-----';
    const c = loadConfig({
      ...base,
      JWT_PRIVATE_KEY: 'k',
      JWT_PUBLIC_KEY: 'p',
      JWT_KEY_ID: 'nueva',
      JWT_PREVIOUS_PUBLIC_KEY: pub,
      JWT_PREVIOUS_KEY_ID: 'vieja',
    });
    expect(c.jwt?.previous).toEqual({ publicKey: pub.replace(/\\n/g, '\n'), keyId: 'vieja' });
    expect(loadConfig({ ...base }).jwt).toBeUndefined();
    expect(() => loadConfig({ ...base, JWT_PREVIOUS_PUBLIC_KEY: pub })).toThrow(
      /JWT_PREVIOUS_KEY_ID/,
    );
    expect(() => loadConfig({ ...base, JWT_PREVIOUS_KEY_ID: 'vieja' })).toThrow(
      /JWT_PREVIOUS_PUBLIC_KEY/,
    );
  });
});

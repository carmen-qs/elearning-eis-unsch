import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/infrastructure/config.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@h/db',
  AUTH_BASE_URL: 'http://auth:3001/',
  CATALOG_BASE_URL: 'http://catalog:3002/',
  INTERNAL_API_TOKEN: 'token-largo-123',
  SMTP_HOST: 'mailpit',
};

describe('loadConfig', () => {
  it('valores por defecto', () => {
    expect(loadConfig(base)).toMatchObject({
      port: 3007,
      emailSender: 'smtp',
      maxAttempts: 5,
      expiryNoticeDays: 3,
      authBaseUrl: 'http://auth:3001',
      smtp: { host: 'mailpit', port: 1025, secure: false },
    });
  });
  it('exige SMTP_HOST con el remitente smtp, contraseña con usuario y el token interno', () => {
    expect(() => loadConfig({ ...base, SMTP_HOST: '' })).toThrow(/SMTP_HOST/);
    expect(() => loadConfig({ ...base, SMTP_USER: 'u' })).toThrow(/SMTP_PASS/);
    expect(() => loadConfig({ ...base, INTERNAL_API_TOKEN: 'corto' })).toThrow(
      /INTERNAL_API_TOKEN/,
    );
    expect(loadConfig({ ...base, EMAIL_SENDER: 'fake', SMTP_HOST: '' }).emailSender).toBe('fake');
  });
  it('en producción: URL pública y sin remitente falso sin permiso; los mensajes no revelan valores', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/PUBLIC_WEB_URL/);
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        PUBLIC_WEB_URL: 'https://eis.edu.pe',
        EMAIL_SENDER: 'fake',
      }),
    ).toThrow(/ALLOW_FAKE_EMAIL/);
    try {
      loadConfig({ ...base, SMTP_USER: 'usuario-secreto' });
    } catch (e) {
      expect((e as Error).message).not.toContain('usuario-secreto');
    }
  });
  it('ses exige SES_REGION y un MAIL_FROM explícito, y no pide SMTP', () => {
    const ses = { ...base, SMTP_HOST: '', EMAIL_SENDER: 'ses' };
    expect(() => loadConfig({ ...ses, MAIL_FROM: 'no-responder@kawsayyuyay.site' })).toThrow(
      /SES_REGION/,
    );
    expect(() => loadConfig({ ...ses, SES_REGION: 'us-east-1' })).toThrow(/MAIL_FROM/);
    const c = loadConfig({
      ...ses,
      SES_REGION: 'us-east-1',
      MAIL_FROM: 'EIS UNSCH <no-responder@kawsayyuyay.site>',
    });
    expect(c.emailSender).toBe('ses');
    expect(c.ses).toEqual({
      region: 'us-east-1',
      from: 'EIS UNSCH <no-responder@kawsayyuyay.site>',
    });
  });
});

import { describe, expect, it } from 'vitest';
import { register } from '../../../src/application/use-cases/register.js';
import { DomainError } from '../../../src/domain/errors.js';
import { ctx, makeDeps } from '../../support/deps.js';

const input = {
  name: 'Ana Pérez',
  email: 'Ana@UNSCH.edu.pe',
  password: 'una-clave-larga-1',
  ...ctx,
};

describe('register', () => {
  it('crea una cuenta student sin verificar con el correo normalizado', async () => {
    const { deps } = makeDeps();
    const user = await register(deps, input);
    expect(user.role).toBe('student');
    expect(user.email).toBe('ana@unsch.edu.pe');
    expect(user.name).toBe('Ana Pérez');
    expect(user.emailVerifiedAt).toBeNull();
  });

  it('no guarda la contraseña en claro', async () => {
    const { deps } = makeDeps();
    const user = await register(deps, input);
    // El fake antepone "hash:"; la verificación de argon2id real está en la prueba de integración.
    expect(user.passwordHash).toBe(`hash:${input.password}`);
    expect(user.passwordHash).not.toBe(input.password);
  });

  it('rechaza un correo ya registrado aunque cambie la capitalización', async () => {
    const { deps } = makeDeps();
    await register(deps, input);
    await expect(register(deps, { ...input, email: '  ANA@unsch.EDU.pe ' })).rejects.toMatchObject({
      code: 'EMAIL_IN_USE',
    });
  });

  it('rechaza contraseña corta y nombre vacío con VALIDATION_ERROR', async () => {
    const { deps } = makeDeps();
    await expect(register(deps, { ...input, password: 'corta' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(register(deps, { ...input, name: '  ' })).rejects.toBeInstanceOf(DomainError);
  });

  it('envía el correo de verificación en español con vigencia de 24 h', async () => {
    const { deps, emailSender, clock } = makeDeps();
    await register(deps, input);
    expect(emailSender.sent).toHaveLength(1);
    const mail = emailSender.sent[0]!;
    expect(mail).toMatchObject({
      type: 'verify_email',
      to: 'ana@unsch.edu.pe',
      name: 'Ana Pérez',
      locale: 'es',
      requestId: 'req-1',
    });
    expect(mail.link).toMatch(/^https:\/\/eis\.test\/verificar-correo\?token=[\w-]{40,}$/);
    expect(mail.expiresAt!.getTime()).toBe(clock.now().getTime() + 24 * 3_600_000);
  });

  it('guarda solo el hash del token, nunca el token en claro', async () => {
    const { deps, emailSender, emailTokens } = makeDeps();
    await register(deps, input);
    const plain = new URL(emailSender.sent[0]!.link).searchParams.get('token')!;
    expect(emailTokens.tokens).toHaveLength(1);
    expect(emailTokens.tokens[0]!.tokenHash).not.toBe(plain);
    expect(JSON.stringify(emailTokens.tokens)).not.toContain(plain);
    expect(emailTokens.tokens[0]!.type).toBe('verify_email');
  });

  it('si falla el servicio de correo, la cuenta se crea igual y se registra una advertencia', async () => {
    const { deps, emailSender, users, logger } = makeDeps();
    emailSender.failNext = true;
    const user = await register(deps, input);
    expect(users.users.has(user.id)).toBe(true);
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/token=/);
  });

  it('registra el evento register sin datos sensibles', async () => {
    const { deps, audit } = makeDeps();
    const user = await register(deps, input);
    const [ev] = audit.ofType('register');
    expect(ev).toMatchObject({ userId: user.id, ip: ctx.ip, requestId: ctx.requestId });
    expect(JSON.stringify(ev)).not.toContain(input.password);
  });
});

describe('register: límite por IP (hallazgo 6)', () => {
  it('limita los registros por IP y responde RATE_LIMITED con Retry-After', async () => {
    const { deps } = makeDeps();
    for (let i = 0; i < 20; i++) {
      await register(deps, { ...input, email: `u${i}@unsch.edu.pe` });
    }
    await expect(register(deps, { ...input, email: 'u99@unsch.edu.pe' })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      details: { retryAfterSeconds: expect.any(Number) },
    });
  });

  it('cuenta también los intentos con correo duplicado (sin enumerar ni saturar)', async () => {
    const { deps, users } = makeDeps();
    await register(deps, input);
    for (let i = 0; i < 19; i++) {
      await register(deps, input).catch(() => undefined);
    }
    await expect(register(deps, input)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(await users.findByEmail('ana@unsch.edu.pe')).not.toBeNull();
  });

  it('otra IP tiene su propio cupo', async () => {
    const { deps } = makeDeps();
    for (let i = 0; i < 20; i++) await register(deps, { ...input, email: `u${i}@unsch.edu.pe` });
    await expect(
      register(deps, { ...input, ip: '198.51.100.9', email: 'z@unsch.edu.pe' }),
    ).resolves.toBeDefined();
  });
});

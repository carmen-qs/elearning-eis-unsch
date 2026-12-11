import { describe, expect, it, vi } from 'vitest';
import { forgotPassword } from '../../../src/application/use-cases/forgot-password.js';
import { issueEmailToken } from '../../../src/application/use-cases/issue-email-token.js';
import { login } from '../../../src/application/use-cases/login.js';
import { resetPassword } from '../../../src/application/use-cases/reset-password.js';
import { resendVerification } from '../../../src/application/use-cases/verify-email.js';
import { DomainError } from '../../../src/domain/errors.js';
import { claimsOf, ctx, makeDeps, seedUser } from '../../support/deps.js';

// data-model.md: email_tokens.type = reset_password, email_tokens.expires_at (1 h), email_tokens.used_at
const email = 'ana@unsch.edu.pe';
const oldPassword = 'una-clave-larga-1';
const newPassword = 'nueva-clave-segura-2';
const H = 3_600_000;

async function setup() {
  const s = makeDeps({ maxActiveSessions: 2 });
  const user = await seedUser(s, { verified: true });
  const tokenOf = (i: number) => new URL(s.emailSender.sent[i]!.link).searchParams.get('token')!;
  return { ...s, user, tokenOf };
}

describe('forgotPassword', () => {
  it('envía el correo de recuperación en español con vigencia de 1 h', async () => {
    const { deps, emailSender, clock } = await setup();
    await forgotPassword(deps, { email: ' ANA@unsch.edu.pe ', ...ctx });
    expect(emailSender.sent).toHaveLength(1);
    const mail = emailSender.sent[0]!;
    expect(mail).toMatchObject({
      type: 'reset_password',
      to: email,
      locale: 'es',
      requestId: ctx.requestId,
    });
    expect(mail.link).toMatch(/^https:\/\/eis\.test\/restablecer-contrasena\?token=[\w-]{40,}$/);
    expect(mail.expiresAt!.getTime()).toBe(clock.now().getTime() + H);
  });

  it('guarda solo el hash del token con tipo reset_password', async () => {
    const { deps, emailTokens, tokenOf } = await setup();
    await forgotPassword(deps, { email, ...ctx });
    expect(emailTokens.tokens).toHaveLength(1);
    expect(emailTokens.tokens[0]!.type).toBe('reset_password');
    expect(JSON.stringify(emailTokens.tokens)).not.toContain(tokenOf(0));
  });

  it('registra password_reset_requested', async () => {
    const { deps, audit, user } = await setup();
    await forgotPassword(deps, { email, ...ctx });
    expect(audit.ofType('password_reset_requested')[0]).toMatchObject({
      userId: user.id,
      ip: ctx.ip,
    });
  });

  it('con un correo inexistente responde igual: no envía nada, no falla y no revela la cuenta', async () => {
    const { deps, emailSender, audit } = await setup();
    await expect(forgotPassword(deps, { email: 'nadie@x.pe', ...ctx })).resolves.toBeUndefined();
    expect(emailSender.sent).toHaveLength(0);
    expect(audit.ofType('password_reset_requested')[0]).toMatchObject({ userId: null });
  });

  it('una solicitud nueva invalida el token anterior', async () => {
    const { deps, tokenOf } = await setup();
    await forgotPassword(deps, { email, ...ctx });
    await forgotPassword(deps, { email, ...ctx });
    await expect(
      resetPassword(deps, { token: tokenOf(0), password: newPassword, ...ctx }),
    ).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
    await expect(
      resetPassword(deps, { token: tokenOf(1), password: newPassword, ...ctx }),
    ).resolves.toBeUndefined();
  });

  it('limita a 3 solicitudes por hora, también para cuentas inexistentes, y se recupera', async () => {
    const { deps, clock } = await setup();
    for (let i = 0; i < 3; i++) await forgotPassword(deps, { email, ...ctx });
    await expect(forgotPassword(deps, { email, ...ctx })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      details: { retryAfterSeconds: expect.any(Number) },
    });
    for (let i = 0; i < 3; i++)
      await forgotPassword(deps, { email: 'nadie@x.pe', ip: '198.51.100.8', requestId: 'r' });
    await expect(
      forgotPassword(deps, { email: 'nadie@x.pe', ip: '198.51.100.9', requestId: 'r' }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    clock.advance(H + 1000);
    await expect(forgotPassword(deps, { email, ...ctx })).resolves.toBeUndefined();
  });

  it('el límite es independiente del de reenvío de verificación', async () => {
    const { deps } = await setup();
    for (let i = 0; i < 3; i++) await resendVerification(deps, { email, ...ctx });
    await expect(forgotPassword(deps, { email, ...ctx })).resolves.toBeUndefined();
  });

  it('un fallo del servicio de correo no impide la respuesta (se advierte)', async () => {
    const { deps, emailSender, logger } = await setup();
    emailSender.failNext = true;
    await expect(forgotPassword(deps, { email, ...ctx })).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/token=/);
  });
});

describe('resetPassword', () => {
  it('cambia la contraseña, consume el token y registra password_reset_done', async () => {
    const { deps, users, user, tokenOf, audit } = await setup();
    await forgotPassword(deps, { email, ...ctx });
    await resetPassword(deps, { token: tokenOf(0), password: newPassword, ...ctx });
    expect(users.users.get(user.id)!.passwordHash).toBe(`hash:${newPassword}`);
    expect(audit.ofType('password_reset_done')[0]).toMatchObject({ userId: user.id });
    expect(JSON.stringify(audit.events)).not.toContain(newPassword);
  });

  it('después del cambio solo sirve la contraseña nueva', async () => {
    const { deps, tokenOf } = await setup();
    await forgotPassword(deps, { email, ...ctx });
    await resetPassword(deps, { token: tokenOf(0), password: newPassword, ...ctx });
    await expect(login(deps, { email, password: oldPassword, ...ctx })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    await expect(login(deps, { email, password: newPassword, ...ctx })).resolves.toBeDefined();
  });

  it('cierra todas las sesiones de la cuenta (y solo las de esa cuenta) con motivo password_reset', async () => {
    const { deps, sessions, sessionHistory, clock, user, tokenOf } = await setup();
    const a = await login(deps, { email, password: oldPassword, ...ctx });
    clock.advance(1000);
    const b = await login(deps, { email, password: oldPassword, ...ctx });
    const otherUser = await seedUser(
      { deps, clock, users: deps.users, hasher: deps.hasher } as never,
      { email: 'b@unsch.edu.pe' },
    );
    const c = await login(deps, { email: otherUser.email, password: oldPassword, ...ctx });
    await forgotPassword(deps, { email, ...ctx });
    await resetPassword(deps, { token: tokenOf(0), password: newPassword, ...ctx });
    expect(await sessions.listActive(user.id)).toHaveLength(0);
    for (const res of [a, b]) {
      expect(sessionHistory.records.get(claimsOf(res.accessToken).sid!)).toMatchObject({
        endReason: 'password_reset',
      });
    }
    expect(await sessions.exists(otherUser.id, claimsOf(c.accessToken).sid!)).toBe(true);
  });

  it('el token es de un solo uso', async () => {
    const { deps, tokenOf } = await setup();
    await forgotPassword(deps, { email, ...ctx });
    await resetPassword(deps, { token: tokenOf(0), password: newPassword, ...ctx });
    await expect(
      resetPassword(deps, { token: tokenOf(0), password: 'otra-clave-larga-3', ...ctx }),
    ).rejects.toMatchObject({
      code: 'TOKEN_INVALID',
      message: expect.stringContaining('ya fue usado'),
    });
  });

  it('vence a la hora exacta e informa el motivo', async () => {
    const { deps, clock, tokenOf, users, user } = await setup();
    await forgotPassword(deps, { email, ...ctx });
    clock.advance(H - 1000);
    await expect(
      resetPassword(deps, { token: tokenOf(0), password: newPassword, ...ctx }),
    ).resolves.toBeUndefined();
    await forgotPassword(deps, { email, ...ctx });
    clock.advance(H);
    await expect(
      resetPassword(deps, { token: tokenOf(1), password: 'otra-clave-larga-3', ...ctx }),
    ).rejects.toMatchObject({
      code: 'TOKEN_INVALID',
      message: expect.stringContaining('venció'),
    });
    expect(users.users.get(user.id)!.passwordHash).toBe(`hash:${newPassword}`);
  });

  it('rechaza un token desconocido', async () => {
    const { deps } = await setup();
    await expect(
      resetPassword(deps, { token: 'x'.repeat(43), password: newPassword, ...ctx }),
    ).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
  });

  it('un token de verificación de correo no sirve para recuperar la contraseña', async () => {
    const { deps, user, emailSender } = await setup();
    await issueEmailToken(deps, user, 'verify_email', 'r');
    const verifyToken = new URL(emailSender.sent[0]!.link).searchParams.get('token')!;
    await expect(
      resetPassword(deps, { token: verifyToken, password: newPassword, ...ctx }),
    ).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
  });

  it('una contraseña que no cumple la política da VALIDATION_ERROR y NO consume el token', async () => {
    const { deps, tokenOf } = await setup();
    await forgotPassword(deps, { email, ...ctx });
    await expect(
      resetPassword(deps, { token: tokenOf(0), password: 'corta', ...ctx }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      resetPassword(deps, { token: tokenOf(0), password: newPassword, ...ctx }),
    ).resolves.toBeUndefined();
  });

  it('si la cola de argon2 está llena responde SERVICE_BUSY y no gasta el token', async () => {
    const { deps, tokenOf } = await setup();
    await forgotPassword(deps, { email, ...ctx });
    vi.spyOn(deps.hasher, 'hash').mockRejectedValueOnce(
      new DomainError('SERVICE_BUSY', 'saturado', { retryAfterSeconds: 2 }),
    );
    await expect(
      resetPassword(deps, { token: tokenOf(0), password: newPassword, ...ctx }),
    ).rejects.toMatchObject({ code: 'SERVICE_BUSY' });
    await expect(
      resetPassword(deps, { token: tokenOf(0), password: newPassword, ...ctx }),
    ).resolves.toBeUndefined();
  });
});

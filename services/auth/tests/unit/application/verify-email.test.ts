import { describe, expect, it } from 'vitest';
import { register } from '../../../src/application/use-cases/register.js';
import {
  resendVerification,
  verifyEmail,
} from '../../../src/application/use-cases/verify-email.js';
import { ctx, makeDeps } from '../../support/deps.js';

const input = { name: 'Ana', email: 'ana@unsch.edu.pe', password: 'una-clave-larga-1', ...ctx };
const H = 3_600_000;

async function registered() {
  const s = makeDeps();
  const user = await register(s.deps, input);
  const tokenOf = (i: number) => new URL(s.emailSender.sent[i]!.link).searchParams.get('token')!;
  return { ...s, user, tokenOf };
}

describe('verifyEmail', () => {
  it('con un token vigente marca la cuenta como verificada y audita', async () => {
    const { deps, users, user, tokenOf, audit } = await registered();
    await verifyEmail(deps, { token: tokenOf(0), ...ctx });
    expect(users.users.get(user.id)!.emailVerifiedAt).not.toBeNull();
    expect(audit.ofType('email_verified')[0]).toMatchObject({ userId: user.id });
  });

  it('rechaza un token desconocido', async () => {
    const { deps } = await registered();
    await expect(verifyEmail(deps, { token: 'x'.repeat(43), ...ctx })).rejects.toMatchObject({
      code: 'TOKEN_INVALID',
    });
  });

  it('rechaza un token vencido (24 h) e indica el motivo', async () => {
    const { deps, clock, tokenOf, users, user } = await registered();
    clock.advance(24 * H);
    await expect(verifyEmail(deps, { token: tokenOf(0), ...ctx })).rejects.toMatchObject({
      code: 'TOKEN_INVALID',
      message: expect.stringContaining('venció'),
    });
    expect(users.users.get(user.id)!.emailVerifiedAt).toBeNull();
  });

  it('es de un solo uso', async () => {
    const { deps, tokenOf } = await registered();
    await verifyEmail(deps, { token: tokenOf(0), ...ctx });
    await expect(verifyEmail(deps, { token: tokenOf(0), ...ctx })).rejects.toMatchObject({
      code: 'TOKEN_INVALID',
      message: expect.stringContaining('ya fue usado'),
    });
  });

  it('un token reemplazado por un reenvío deja de servir', async () => {
    const { deps, tokenOf } = await registered();
    await resendVerification(deps, { email: input.email, ...ctx });
    await expect(verifyEmail(deps, { token: tokenOf(0), ...ctx })).rejects.toMatchObject({
      code: 'TOKEN_INVALID',
    });
    await expect(verifyEmail(deps, { token: tokenOf(1), ...ctx })).resolves.toBeUndefined();
  });
});

describe('resendVerification', () => {
  it('reenvía el correo a una cuenta sin verificar', async () => {
    const { deps, emailSender } = await registered();
    await resendVerification(deps, { email: ' ANA@unsch.edu.pe ', ...ctx });
    expect(emailSender.sent).toHaveLength(2);
    expect(emailSender.sent[1]).toMatchObject({ type: 'verify_email', to: 'ana@unsch.edu.pe' });
  });

  it('no envía ni lanza error si la cuenta no existe o ya está verificada (no revela datos)', async () => {
    const { deps, emailSender, tokenOf } = await registered();
    await verifyEmail(deps, { token: tokenOf(0), ...ctx });
    await expect(resendVerification(deps, { email: input.email, ...ctx })).resolves.toBeUndefined();
    await expect(
      resendVerification(deps, { email: 'nadie@x.pe', ...ctx }),
    ).resolves.toBeUndefined();
    expect(emailSender.sent).toHaveLength(1);
  });

  it('limita a 3 reenvíos por hora y luego vuelve a permitir', async () => {
    const { deps, clock, emailSender } = await registered();
    for (let i = 0; i < 3; i++) await resendVerification(deps, { email: input.email, ...ctx });
    await expect(resendVerification(deps, { email: input.email, ...ctx })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      details: { retryAfterSeconds: expect.any(Number) },
    });
    expect(emailSender.sent).toHaveLength(4); // registro + 3 reenvíos
    clock.advance(H + 1000);
    await expect(resendVerification(deps, { email: input.email, ...ctx })).resolves.toBeUndefined();
  });

  it('aplica el mismo límite a correos inexistentes (sin enumeración)', async () => {
    const { deps } = await registered();
    for (let i = 0; i < 3; i++) await resendVerification(deps, { email: 'nadie@x.pe', ...ctx });
    await expect(resendVerification(deps, { email: 'nadie@x.pe', ...ctx })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
  });
});

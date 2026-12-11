import { describe, expect, it } from 'vitest';
import {
  acceptInvitation,
  expireInvitations,
  getInvitation,
  inviteTeacher,
  listInvitations,
  resendInvitation,
  revokeInvitation,
} from '../../../src/application/use-cases/teacher-onboarding/index.js';
import { ctx, claimsOf, makeDeps, seedDirectorUser, seedUser } from '../../support/deps.js';

// Spec 017 (US2): la Dirección invita a un docente; el invitado acepta con un enlace de un solo uso.

async function setup() {
  const s = makeDeps();
  const dir = await seedDirectorUser(s);
  const invite = (email = 'luis@unsch.edu.pe', name = 'Luis Huamán') =>
    inviteTeacher(s.deps, { actorId: dir.id, name, email, ...ctx });
  /** Token en claro del último correo de invitación. */
  const lastToken = () => {
    const m = [...s.emailSender.sent].reverse().find((e) => e.type === 'teacher_invitation');
    return m!.link.split('/invitacion/')[1]!;
  };
  return { s, dir, invite, lastToken };
}

describe('invitar', () => {
  it('crea la invitación pendiente por 7 días y envía el correo con el enlace', async () => {
    const { s, dir, invite, lastToken } = await setup();
    const inv = await invite(' LUIS@unsch.edu.pe ');
    expect(inv).toMatchObject({
      email: 'luis@unsch.edu.pe',
      name: 'Luis Huamán',
      status: 'pending',
      invitedBy: dir.id,
      resendCount: 0,
    });
    expect(inv.expiresAt.getTime() - s.clock.now().getTime()).toBe(7 * 86_400_000);
    const mail = s.emailSender.sent.at(-1)!;
    expect(mail).toMatchObject({
      type: 'teacher_invitation',
      to: 'luis@unsch.edu.pe',
      name: 'Luis Huamán',
      inviterName: 'Dirección',
      locale: 'es',
    });
    expect(mail.link).toBe(`https://eis.test/invitacion/${lastToken()}`);
    // el token en claro nunca se guarda
    expect(inv.tokenHash).toBe(s.deps.opaque.hash(lastToken()));
    expect(s.audit.ofType('teacher_invitation.created')[0]).toMatchObject({
      userId: null,
      metadata: { actorId: dir.id, email: 'luis@unsch.edu.pe', invitationId: inv.id },
    });
    expect(JSON.stringify(s.audit.events)).not.toContain(lastToken());
    expect(JSON.stringify(s.logger.warn.mock.calls)).not.toContain(lastToken());
  });

  it('rechaza un duplicado pendiente y un correo que ya es docente o Dirección', async () => {
    const { s, invite } = await setup();
    await invite();
    await expect(invite()).rejects.toMatchObject({ code: 'INVITATION_PENDING' });
    const t = await seedUser(s, { email: 'doc@unsch.edu.pe' });
    t.role = 'teacher';
    await expect(invite('doc@unsch.edu.pe')).rejects.toMatchObject({ code: 'ALREADY_TEACHER' });
    await expect(invite('dir@unsch.edu.pe')).rejects.toMatchObject({ code: 'ALREADY_TEACHER' });
    await expect(invite('no-es-correo')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('solo la Dirección invita, reenvía, revoca y lista', async () => {
    const { s, invite } = await setup();
    const inv = await invite();
    const ana = await seedUser(s);
    const as = { actorId: ana.id, ...ctx };
    await expect(
      inviteTeacher(s.deps, { ...as, name: 'Otro Docente', email: 'otro@unsch.edu.pe' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(resendInvitation(s.deps, { ...as, invitationId: inv.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(revokeInvitation(s.deps, { ...as, invitationId: inv.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(listInvitations(s.deps, { actorId: ana.id, limit: 20 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('reenviar, revocar, listar y vencer', () => {
  it('reenviar renueva el token y el vencimiento; el enlace viejo deja de servir', async () => {
    const { s, dir, invite, lastToken } = await setup();
    const inv = await invite();
    const old = lastToken();
    s.clock.advance(8 * 86_400_000); // ya vencida
    expect((await listInvitations(s.deps, { actorId: dir.id, limit: 20 })).items[0]!.status).toBe(
      'expired',
    );
    const again = await resendInvitation(s.deps, { actorId: dir.id, invitationId: inv.id, ...ctx });
    expect(again).toMatchObject({ status: 'pending', resendCount: 1 });
    expect(again.expiresAt.getTime() - s.clock.now().getTime()).toBe(7 * 86_400_000);
    expect(lastToken()).not.toBe(old);
    await expect(getInvitation(s.deps, { token: old, ...ctx })).rejects.toMatchObject({
      code: 'INVITATION_INVALID',
    });
    expect((await getInvitation(s.deps, { token: lastToken(), ...ctx })).status).toBe('pending');
    expect(s.audit.ofType('teacher_invitation.resent')).toHaveLength(1);
  });

  it('revocar: el enlace responde «revocada»; no se puede reenviar ni revocar otra vez', async () => {
    const { s, dir, invite, lastToken } = await setup();
    const inv = await invite();
    const out = await revokeInvitation(s.deps, { actorId: dir.id, invitationId: inv.id, ...ctx });
    expect(out.status).toBe('revoked');
    await expect(getInvitation(s.deps, { token: lastToken(), ...ctx })).rejects.toMatchObject({
      code: 'INVITATION_REVOKED',
    });
    await expect(
      revokeInvitation(s.deps, { actorId: dir.id, invitationId: inv.id, ...ctx }),
    ).rejects.toMatchObject({ code: 'INVITATION_NOT_PENDING' });
    await expect(
      resendInvitation(s.deps, { actorId: dir.id, invitationId: inv.id, ...ctx }),
    ).rejects.toMatchObject({ code: 'INVITATION_NOT_RESENDABLE' });
    expect(s.audit.ofType('teacher_invitation.revoked')).toHaveLength(1);
  });

  it('el trabajo diario marca vencidas las pendientes que pasaron su fecha', async () => {
    const { s, invite, lastToken } = await setup();
    await invite();
    await invite('otra@unsch.edu.pe', 'Otra Persona');
    expect(await expireInvitations(s.deps, ctx)).toBe(0);
    s.clock.advance(7 * 86_400_000 + 1);
    expect(await expireInvitations(s.deps, ctx)).toBe(2);
    expect(s.audit.ofType('teacher_invitation.expired')).toHaveLength(2);
    await expect(getInvitation(s.deps, { token: lastToken(), ...ctx })).rejects.toMatchObject({
      code: 'INVITATION_EXPIRED',
    });
  });
});

describe('aceptar', () => {
  it('sin cuenta: crea la cuenta docente verificada, abre la sesión y cierra la invitación', async () => {
    const { s, dir, invite, lastToken } = await setup();
    const inv = await invite();
    const page = await getInvitation(s.deps, { token: lastToken(), ...ctx });
    expect(page).toMatchObject({
      status: 'pending',
      name: 'Luis Huamán',
      emailMasked: 'l••s@unsch.edu.pe',
      hasAccount: false,
    });
    const out = await acceptInvitation(s.deps, {
      token: lastToken(),
      name: 'Luis Huamán Quispe',
      password: 'una-clave-larga-1',
      ...ctx,
    });
    expect(out.user).toMatchObject({
      email: 'luis@unsch.edu.pe',
      name: 'Luis Huamán Quispe',
      role: 'teacher',
    });
    expect(out.user.emailVerifiedAt).not.toBeNull();
    expect(claimsOf(out.accessToken)).toMatchObject({ sub: out.user.id, role: 'teacher' });
    expect(s.roleChanges.changes.at(-1)).toMatchObject({
      targetUserId: out.user.id,
      changedBy: dir.id,
      toRole: 'teacher',
      source: 'invitation',
    });
    expect(s.audit.ofType('teacher_invitation.accepted')[0]).toMatchObject({
      userId: out.user.id,
      metadata: { invitationId: inv.id, actorId: out.user.id },
    });
    await expect(getInvitation(s.deps, { token: lastToken(), ...ctx })).rejects.toMatchObject({
      code: 'INVITATION_USED',
    });
    await expect(
      acceptInvitation(s.deps, { token: lastToken(), password: 'una-clave-larga-1', ...ctx }),
    ).rejects.toMatchObject({ code: 'INVITATION_USED' });
  });

  it('sin cuenta: contraseña débil o sin nombre → error y la invitación sigue pendiente', async () => {
    const { s, invite, lastToken } = await setup();
    await invite();
    await expect(
      acceptInvitation(s.deps, { token: lastToken(), password: 'corta', ...ctx }),
    ).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
    expect((await getInvitation(s.deps, { token: lastToken(), ...ctx })).status).toBe('pending');
  });

  it('con cuenta: pide iniciar sesión; con la cuenta del mismo correo pasa a docente y cierra su postulación', async () => {
    const { s, invite, lastToken } = await setup();
    const luis = await seedUser(s, { email: 'luis@unsch.edu.pe', verified: true });
    s.invitations.pendingApplications.add(luis.id);
    await invite();
    expect((await getInvitation(s.deps, { token: lastToken(), ...ctx })).hasAccount).toBe(true);
    await expect(
      acceptInvitation(s.deps, { token: lastToken(), password: 'una-clave-larga-1', ...ctx }),
    ).rejects.toMatchObject({ code: 'LOGIN_REQUIRED' });

    const otra = await seedUser(s, { email: 'otra@unsch.edu.pe' });
    await expect(
      acceptInvitation(s.deps, { token: lastToken(), actorId: otra.id, ...ctx }),
    ).rejects.toMatchObject({ code: 'INVITATION_EMAIL_MISMATCH' });

    const out = await acceptInvitation(s.deps, { token: lastToken(), actorId: luis.id, ...ctx });
    expect(out.user).toMatchObject({ id: luis.id, role: 'teacher' });
    expect(s.invitations.closedApplications).toEqual([
      { userId: luis.id, status: 'approved_by_invitation' },
    ]);
    expect(s.roleChanges.changes.at(-1)).toMatchObject({ source: 'invitation' });
  });

  it('un enlace inexistente, vencido o revocado no sirve; el límite por IP responde 429', async () => {
    const { s, invite, lastToken } = await setup();
    await expect(getInvitation(s.deps, { token: 'x'.repeat(43), ...ctx })).rejects.toMatchObject({
      code: 'INVITATION_INVALID',
    });
    await invite();
    s.clock.advance(7 * 86_400_000);
    await expect(
      acceptInvitation(s.deps, { token: lastToken(), password: 'una-clave-larga-1', ...ctx }),
    ).rejects.toMatchObject({ code: 'INVITATION_EXPIRED' });
    // 10 intentos cada 15 min por IP: tras adelantar el reloj la ventana es nueva y ya se contó 1
    for (let i = 0; i < 9; i++)
      await getInvitation(s.deps, { token: 'x'.repeat(43), ...ctx }).catch(() => undefined);
    await expect(getInvitation(s.deps, { token: lastToken(), ...ctx })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('si dos aceptan a la vez, solo uno gana', async () => {
    const { s, invite, lastToken } = await setup();
    await invite();
    const token = lastToken();
    const results = await Promise.allSettled([
      acceptInvitation(s.deps, { token, password: 'una-clave-larga-1', ...ctx }),
      acceptInvitation(s.deps, { token, password: 'una-clave-larga-1', ...ctx }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'INVITATION_USED' },
    });
    expect([...s.users.users.values()].filter((u) => u.email === 'luis@unsch.edu.pe')).toHaveLength(
      1,
    );
  });
});

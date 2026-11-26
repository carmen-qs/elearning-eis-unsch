import { describe, expect, it } from 'vitest';
import { changeRole } from '../../../src/application/use-cases/change-role.js';
import { seedDirector } from '../../../src/application/use-cases/seed-director.js';
import { ctx, makeDeps, seedDirectorUser, seedUser } from '../../support/deps.js';

describe('change-role', () => {
  it('la Dirección asigna un rol, y se registra quién, cuándo y de qué a qué rol', async () => {
    const s = makeDeps();
    const dir = await seedDirectorUser(s);
    const ana = await seedUser(s);
    const out = await changeRole(s.deps, {
      actorId: dir.id,
      targetId: ana.id,
      role: 'teacher',
      ...ctx,
    });
    expect(out.role).toBe('teacher');
    expect(s.roleChanges.changes).toEqual([
      expect.objectContaining({
        targetUserId: ana.id,
        changedBy: dir.id,
        fromRole: 'student',
        toRole: 'teacher',
        createdAt: s.clock.now(),
      }),
    ]);
    expect(s.audit.ofType('role_changed')[0]).toMatchObject({
      userId: ana.id,
      metadata: { changedBy: dir.id, from: 'student', to: 'teacher' },
    });
  });

  it('un estudiante o docente no puede asignar roles (FORBIDDEN) y no cambia nada', async () => {
    const s = makeDeps();
    const ana = await seedUser(s);
    const luis = await seedUser(s, { email: 'luis@unsch.edu.pe' });
    await expect(
      changeRole(s.deps, { actorId: ana.id, targetId: luis.id, role: 'director', ...ctx }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(luis.role).toBe('student');
    expect(s.roleChanges.changes).toHaveLength(0);
  });

  it('un token viejo de Dirección no sirve si la cuenta ya no es Dirección (se vuelve a leer el rol)', async () => {
    const s = makeDeps();
    const dir = await seedDirectorUser(s);
    const ana = await seedUser(s);
    dir.role = 'student';
    await expect(
      changeRole(s.deps, { actorId: dir.id, targetId: ana.id, role: 'teacher', ...ctx }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('cuenta inexistente → NOT_FOUND', async () => {
    const s = makeDeps();
    const dir = await seedDirectorUser(s);
    await expect(
      changeRole(s.deps, {
        actorId: dir.id,
        targetId: crypto.randomUUID(),
        role: 'teacher',
        ...ctx,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('mismo rol → VALIDATION_ERROR y no se registra un cambio', async () => {
    const s = makeDeps();
    const dir = await seedDirectorUser(s);
    const ana = await seedUser(s);
    await expect(
      changeRole(s.deps, { actorId: dir.id, targetId: ana.id, role: 'student', ...ctx }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(s.roleChanges.changes).toHaveLength(0);
  });
});

describe('seed-director', () => {
  const seed = {
    name: 'Dirección EIS',
    email: 'Direccion@UNSCH.edu.pe',
    password: 'clave-direccion-1',
  };

  it('crea la cuenta Dirección con el correo normalizado y ya verificado', async () => {
    const s = makeDeps();
    await seedDirector(s.deps, seed);
    const u = await s.users.findByEmail('direccion@unsch.edu.pe');
    expect(u).toMatchObject({ role: 'director', name: 'Dirección EIS' });
    expect(u?.emailVerifiedAt).not.toBeNull();
    expect(u?.passwordHash).not.toBe(seed.password);
  });

  it('es idempotente: una segunda ejecución no crea otra cuenta', async () => {
    const s = makeDeps();
    await seedDirector(s.deps, seed);
    await seedDirector(s.deps, seed);
    await seedDirector(s.deps, { ...seed, email: 'otra@unsch.edu.pe' });
    expect([...s.users.users.values()].filter((u) => u.role === 'director')).toHaveLength(1);
  });

  it('sin variables solo advierte y no crea nada', async () => {
    const s = makeDeps();
    await seedDirector(s.deps, undefined);
    expect(s.users.users.size).toBe(0);
    expect(s.logger.warn).toHaveBeenCalled();
  });

  it('con una contraseña que incumple la política advierte, sin registrar la contraseña', async () => {
    const s = makeDeps();
    await seedDirector(s.deps, { ...seed, password: 'corta' });
    expect(s.users.users.size).toBe(0);
    expect(JSON.stringify(s.logger.warn.mock.calls)).not.toContain('corta');
  });

  it('si el correo ya existe como otra cuenta, la promueve a Dirección y la verifica', async () => {
    const s = makeDeps();
    const ana = await seedUser(s, { email: 'direccion@unsch.edu.pe' });
    await seedDirector(s.deps, seed);
    expect(ana.role).toBe('director');
    expect(ana.emailVerifiedAt).not.toBeNull();
  });

  it('nunca registra la contraseña en los logs', async () => {
    const s = makeDeps();
    await seedDirector(s.deps, seed);
    await seedDirector(s.deps, seed);
    expect(JSON.stringify(s.logger.warn.mock.calls)).not.toContain(seed.password);
  });
});

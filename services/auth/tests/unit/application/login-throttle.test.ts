import { describe, expect, it } from 'vitest';
import { login } from '../../../src/application/use-cases/login.js';
import { ctx, makeDeps, seedUser } from '../../support/deps.js';

const good = { email: 'ana@unsch.edu.pe', password: 'una-clave-larga-1', ...ctx };
const bad = { ...good, password: 'incorrecta-123' };

async function failTimes(s: ReturnType<typeof makeDeps>, n: number, input = bad) {
  for (let i = 0; i < n; i++) {
    await expect(login(s.deps, input)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  }
}

describe('login: protección contra fuerza bruta (US5)', () => {
  it('tras 5 fallos en una cuenta, el sexto intento se bloquea aun con la contraseña correcta', async () => {
    const s = makeDeps();
    await seedUser(s);
    await failTimes(s, 5);
    await expect(login(s.deps, good)).rejects.toMatchObject({
      code: 'LOCKED',
      details: { retryAfterSeconds: 900 },
    });
    expect(s.audit.ofType('login_blocked')).toHaveLength(1);
  });

  it('el bloqueo se comprueba antes de consultar la base de datos o calcular argon2', async () => {
    const s = makeDeps();
    await seedUser(s);
    await failTimes(s, 5);
    let calls = 0;
    const { hash, verify } = s.deps.hasher;
    s.deps.hasher.hash = (...a) => (calls++, hash.apply(s.deps.hasher, a));
    s.deps.hasher.verify = (...a) => (calls++, verify.apply(s.deps.hasher, a));
    s.deps.users.findByEmail = () => {
      throw new Error('no debe consultar la base de datos');
    };
    await expect(login(s.deps, good)).rejects.toMatchObject({ code: 'LOCKED' });
    expect(calls).toBe(0);
  });

  it('5 fallos desde una IP contra cuentas distintas bloquean esa IP para cualquier cuenta', async () => {
    const s = makeDeps();
    await seedUser(s);
    for (let i = 0; i < 5; i++) {
      await expect(login(s.deps, { ...bad, email: `x${i}@unsch.edu.pe` })).rejects.toMatchObject({
        code: 'INVALID_CREDENTIALS',
      });
    }
    await expect(login(s.deps, good)).rejects.toMatchObject({ code: 'LOCKED' });
    // otra IP no está bloqueada
    await expect(login(s.deps, { ...good, ip: '198.51.100.1' })).resolves.toBeDefined();
  });

  it('una cuenta inexistente se comporta igual que una existente (mismo bloqueo, mismo mensaje)', async () => {
    const s = makeDeps();
    await seedUser(s);
    const ghost = { ...bad, email: 'nadie@unsch.edu.pe' };
    await failTimes(s, 5, ghost);
    const blockedGhost = await login(s.deps, ghost).catch((e) => e);
    const s2 = makeDeps();
    await seedUser(s2);
    await failTimes(s2, 5);
    const blockedReal = await login(s2.deps, bad).catch((e) => e);
    expect(blockedGhost.code).toBe('LOCKED');
    expect(blockedGhost.message).toBe(blockedReal.message);
    expect(blockedGhost.details).toEqual(blockedReal.details);
  });

  it('el mensaje indica cuánto esperar y no menciona la cuenta', async () => {
    const s = makeDeps();
    await seedUser(s);
    await failTimes(s, 5);
    const err = await login(s.deps, good).catch((e) => e);
    expect(err.message).toMatch(/minutos|segundos/);
    expect(err.message).not.toMatch(/ana@|cuenta existe/i);
  });

  it('el bloqueo termina solo y el acceso se restablece', async () => {
    const s = makeDeps();
    await seedUser(s);
    await failTimes(s, 5);
    s.clock.advance(901_000);
    await expect(login(s.deps, good)).resolves.toMatchObject({ expiresIn: 900 });
  });

  it('un login correcto reinicia solo el contador de la cuenta, no el de la IP', async () => {
    const s = makeDeps();
    await seedUser(s);
    await failTimes(s, 4);
    await login(s.deps, good); // reinicia la cuenta
    // la IP sigue acumulando: un fallo más (el 5.º de la IP) la bloquea
    await failTimes(s, 1);
    await expect(login(s.deps, good)).rejects.toMatchObject({ code: 'LOCKED' });
  });

  it('SERVICE_BUSY no cuenta como fallo de credenciales', async () => {
    const s = makeDeps();
    await seedUser(s);
    s.deps.hasher.verify = async () => {
      const { DomainError } = await import('../../../src/domain/errors.js');
      throw new DomainError('SERVICE_BUSY', 'saturado', { retryAfterSeconds: 2 });
    };
    for (let i = 0; i < 6; i++) {
      await expect(login(s.deps, good)).rejects.toMatchObject({ code: 'SERVICE_BUSY' });
    }
  });
});

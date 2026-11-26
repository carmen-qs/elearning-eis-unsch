import { describe, expect, it, vi } from 'vitest';
import { login } from '../../../src/application/use-cases/login.js';
import { DomainError } from '../../../src/domain/errors.js';
import { ctx, makeDeps, seedUser } from '../../support/deps.js';

const input = { email: 'ana@unsch.edu.pe', password: 'una-clave-larga-1', ...ctx };
const busy = () =>
  new DomainError('SERVICE_BUSY', 'El servicio está saturado. Intenta de nuevo en unos segundos.', {
    retryAfterSeconds: 2,
  });

describe('login bajo sobrecarga', () => {
  it('si la cola de argon2 está llena responde SERVICE_BUSY sin crear sesión ni registrar un fallo de credenciales', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    vi.spyOn(s.deps.hasher, 'verify').mockRejectedValueOnce(busy());
    await expect(login(s.deps, input)).rejects.toMatchObject({
      code: 'SERVICE_BUSY',
      details: { retryAfterSeconds: 2 },
    });
    expect(await s.sessions.listActive(user.id)).toHaveLength(0);
    expect(s.audit.ofType('login_failed')).toHaveLength(0);
  });

  it('con cuenta inexistente también propaga SERVICE_BUSY', async () => {
    const s = makeDeps();
    vi.spyOn(s.deps.hasher, 'hash').mockRejectedValueOnce(busy());
    await expect(login(s.deps, { ...input, email: 'nadie@x.pe' })).rejects.toMatchObject({
      code: 'SERVICE_BUSY',
    });
  });

  it('se recupera cuando la cola se vacía', async () => {
    const s = makeDeps();
    await seedUser(s);
    vi.spyOn(s.deps.hasher, 'verify').mockRejectedValueOnce(busy());
    await login(s.deps, input).catch(() => undefined);
    await expect(login(s.deps, input)).resolves.toMatchObject({ expiresIn: 900 });
  });
});

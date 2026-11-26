import { describe, expect, it, vi } from 'vitest';
import { login } from '../../../src/application/use-cases/login.js';
import { makeDeps, seedUser } from '../../support/deps.js';

const input = {
  email: 'ana@unsch.edu.pe',
  password: 'una-clave-larga-1',
  ip: '203.0.113.7',
  requestId: 'r',
};

describe('login: compensación ante fallos tras crear la sesión (hallazgo 13)', () => {
  it('si la firma del token falla, la sesión se revoca y su historial se cierra', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    vi.spyOn(s.deps.tokens, 'signAccess').mockRejectedValueOnce(new Error('kms caído'));
    await expect(login(s.deps, input)).rejects.toThrow('kms caído');
    expect(await s.sessions.listActive(user.id)).toHaveLength(0);
    const [row] = [...s.sessionHistory.records.values()];
    expect(row?.endedAt).not.toBeNull();
    expect(s.audit.ofType('login_ok')).toHaveLength(0);
  });

  it('si la auditoría de login_ok falla, el inicio de sesión se completa y se avisa en el log', async () => {
    const s = makeDeps();
    const user = await seedUser(s);
    const record = s.deps.audit.record.bind(s.deps.audit);
    vi.spyOn(s.deps.audit, 'record').mockImplementation(async (e) => {
      if (e.type === 'login_ok') throw new Error('base de datos lenta');
      return record(e);
    });
    await expect(login(s.deps, input)).resolves.toMatchObject({ expiresIn: 900 });
    expect(await s.sessions.listActive(user.id)).toHaveLength(1);
    expect(s.logger.warn).toHaveBeenCalled();
    expect(JSON.stringify(s.logger.warn.mock.calls)).not.toContain(input.password);
  });

  it('un fallo al revocar durante la compensación no oculta el error original', async () => {
    const s = makeDeps();
    await seedUser(s);
    vi.spyOn(s.deps.tokens, 'signAccess').mockRejectedValueOnce(new Error('original'));
    vi.spyOn(s.deps.sessions, 'revoke').mockRejectedValueOnce(new Error('redis caído'));
    await expect(login(s.deps, input)).rejects.toThrow('original');
  });
});

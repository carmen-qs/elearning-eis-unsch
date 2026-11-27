import { describe, expect, it } from 'vitest';
import { getMe } from '../../../src/application/use-cases/get-me.js';
import { makeDeps, seedUser } from '../../support/deps.js';

describe('getMe', () => {
  it('devuelve la cuenta autenticada', async () => {
    const s = makeDeps();
    const user = await seedUser(s, { verified: true });
    await expect(getMe(s.deps, { userId: user.id })).resolves.toMatchObject({
      id: user.id,
      role: 'student',
    });
  });

  it('si la cuenta ya no existe, responde SESSION_CLOSED', async () => {
    const s = makeDeps();
    await expect(getMe(s.deps, { userId: 'no-existe' })).rejects.toMatchObject({
      code: 'SESSION_CLOSED',
    });
  });
});

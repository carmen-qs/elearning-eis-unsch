import { describe, expect, it } from 'vitest';
import { AppError } from '@eis/shared';
import { requireTokenName } from '../../../src/http/middleware/require-token-name.js';

function run(auth: unknown) {
  const res = { locals: { auth } };
  return new Promise<unknown>((resolve) => {
    requireTokenName({} as never, res as never, ((e?: unknown) => resolve(e)) as never);
  });
}

const base = { sub: 'u', sid: 's', role: 'teacher', ev: true };

describe('requireTokenName', () => {
  it('sin name en el contexto responde 401 TOKEN_OUTDATED con mensaje en español', async () => {
    const error = await run(base);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ statusCode: 401, code: 'TOKEN_OUTDATED' });
    expect((error as Error).message).toMatch(/sesi[oó]n/i);
    expect((error as Error).message).toMatch(/renueva|vuelve/i);
  });

  it('un name vacío o solo espacios también se considera ausente', async () => {
    expect(await run({ ...base, name: '' })).toMatchObject({ code: 'TOKEN_OUTDATED' });
    expect(await run({ ...base, name: '   ' })).toMatchObject({ code: 'TOKEN_OUTDATED' });
  });

  it('con name continúa sin error', async () => {
    expect(await run({ ...base, name: 'Ana Pérez' })).toBeUndefined();
  });

  it('sin contexto de autenticación responde 401 UNAUTHORIZED', async () => {
    expect(await run(undefined)).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });
});

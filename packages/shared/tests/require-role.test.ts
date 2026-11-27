import { describe, expect, it } from 'vitest';
import { AppError } from '../src/app-error.js';
import { requireRole } from '../src/require-role.js';

function check(roles: Parameters<typeof requireRole>, auth: unknown) {
  const res = { locals: { auth } };
  return new Promise<unknown>((resolve) => {
    requireRole(...roles)({} as never, res as never, ((e?: unknown) => resolve(e)) as never);
  });
}

const ctx = (role: string) => ({ sub: 'u', sid: 's', role, ev: true });

describe('requireRole', () => {
  it('sin contexto de autenticación responde 401 UNAUTHORIZED', async () => {
    const error = await check(['teacher'], undefined);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });

  it('con un rol no permitido responde 403 FORBIDDEN', async () => {
    expect(await check(['director'], ctx('teacher'))).toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  });

  it('con el rol permitido continúa sin error', async () => {
    expect(await check(['teacher'], ctx('teacher'))).toBeUndefined();
  });

  it('con varios roles permitidos acepta cualquiera de ellos', async () => {
    expect(await check(['teacher', 'director'], ctx('director'))).toBeUndefined();
    expect(await check(['teacher', 'director'], ctx('student'))).toMatchObject({
      statusCode: 403,
    });
  });
});

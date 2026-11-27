import { describe, expect, it } from 'vitest';
import { AppError } from '@eis/shared';
import { DomainError } from '../../../src/domain/errors.js';
import { mapDomainErrors } from '../../../src/http/middleware/domain-errors.js';

function run(err: unknown) {
  const headers: Record<string, string> = {};
  const res = { setHeader: (k: string, v: string) => (headers[k] = v) };
  return new Promise<{ error: unknown; headers: Record<string, string> }>((resolve) => {
    mapDomainErrors(
      err,
      {} as never,
      res as never,
      ((e?: unknown) => resolve({ error: e, headers })) as never,
    );
  });
}

describe('mapDomainErrors', () => {
  it.each([
    ['NOT_FOUND', 404],
    ['NOT_ENROLLED', 403],
    ['REVIEW_EXISTS', 409],
    ['EDIT_CONFLICT', 409],
    ['CHANGE_ALREADY_PENDING', 409],
    ['INVALID_STATE', 409],
    ['COURSE_INCOMPLETE', 422],
    ['CODIGO_DESCONOCIDO', 400],
  ])('traduce %s a HTTP %i', async (code, status) => {
    const { error } = await run(new DomainError(code, 'mensaje', { x: 1 }));
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      statusCode: status,
      code,
      message: 'mensaje',
      details: { x: 1 },
    });
  });

  it('copia retryAfterSeconds a la cabecera Retry-After', async () => {
    const { headers } = await run(
      new DomainError('SERVICE_UNAVAILABLE', 'x', { retryAfterSeconds: 7 }),
    );
    expect(headers['Retry-After']).toBe('7');
  });

  it('deja pasar los errores que no son de dominio', async () => {
    const boom = new Error('otro');
    expect((await run(boom)).error).toBe(boom);
  });
});

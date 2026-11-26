import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { createRequestId } from '../src/request-id.js';

function setup(headers: Record<string, string> = {}) {
  const logger = { info: vi.fn(), child: vi.fn() };
  logger.child.mockReturnValue(logger);
  const req = { headers, method: 'GET', originalUrl: '/x?y=1' } as never;
  const res = Object.assign(new EventEmitter(), {
    locals: {} as Record<string, unknown>,
    statusCode: 200,
    headers: {} as Record<string, string>,
    setHeader(k: string, v: string) {
      this.headers[k.toLowerCase()] = v;
    },
  });
  const next = vi.fn();
  createRequestId({ logger: logger as never })(req, res as never, next);
  return { res, next, logger };
}

describe('createRequestId', () => {
  it('genera un id si la petición no trae uno y lo devuelve en la cabecera', () => {
    const { res, next } = setup();
    expect(res.locals['requestId']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['x-request-id']).toBe(res.locals['requestId']);
    expect(next).toHaveBeenCalledOnce();
  });

  it('respeta un X-Request-Id válido', () => {
    const { res } = setup({ 'x-request-id': 'abc-123_X.1' });
    expect(res.locals['requestId']).toBe('abc-123_X.1');
  });

  it('descarta un X-Request-Id inválido o demasiado largo', () => {
    expect(setup({ 'x-request-id': 'a b\nc' }).res.locals['requestId']).not.toBe('a b\nc');
    expect(setup({ 'x-request-id': 'a'.repeat(100) }).res.locals['requestId']).toHaveLength(36);
  });

  it('crea un logger hijo con el requestId y lo deja en res.locals.log', () => {
    const { res, logger } = setup();
    expect(logger.child).toHaveBeenCalledWith({ requestId: res.locals['requestId'] });
    expect(res.locals['log']).toBe(logger);
  });

  it('registra una línea JSON estructurada al terminar la respuesta', () => {
    const { res, logger } = setup();
    res.statusCode = 201;
    res.emit('finish');
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/x',
        status: 201,
        durationMs: expect.any(Number),
      }),
      'petición completada',
    );
  });
});

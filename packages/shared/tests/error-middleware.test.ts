import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/app-error.js';
import { createErrorMiddleware } from '../src/error-middleware.js';

function run(err: unknown, locals: Record<string, unknown> = {}) {
  const base = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  const res = {
    locals,
    statusCode: 0,
    body: undefined as unknown,
    status(c: number) {
      this.statusCode = c;
      return this;
    },
    json(b: unknown) {
      this.body = b;
      return this;
    },
  };
  createErrorMiddleware(base as never)(err, {} as never, res as never, (() => undefined) as never);
  return { base, res };
}

const bodyParserError = (type: string, status: number) =>
  Object.assign(new Error(type), { type, status, statusCode: status });

describe('errores del cuerpo de la petición (body-parser)', () => {
  it('JSON malformado responde 400 INVALID_JSON en español, sin registrar un error 5xx', () => {
    const { res, base } = run(bodyParserError('entity.parse.failed', 400));
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      error: { code: 'INVALID_JSON', message: 'El cuerpo de la petición no es un JSON válido' },
    });
    expect(base.error).not.toHaveBeenCalled();
  });

  it('cuerpo demasiado grande responde 413 PAYLOAD_TOO_LARGE', () => {
    const { res, base } = run(bodyParserError('entity.too.large', 413));
    expect(res.statusCode).toBe(413);
    expect((res.body as { error: { code: string } }).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(base.error).not.toHaveBeenCalled();
  });

  it('otros errores 4xx de la librería conservan su estado con un mensaje genérico en español', () => {
    const { res } = run(bodyParserError('charset.unsupported', 415));
    expect(res.statusCode).toBe(415);
    expect((res.body as { error: { code: string } }).error.code).toBe('BAD_REQUEST');
  });

  it('un error inesperado sigue siendo 500 y no filtra detalles', () => {
    const { res, base } = run(new Error('secreto interno'));
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secreto');
    expect(base.error).toHaveBeenCalledOnce();
  });
});

describe('logs con id de petición (principio IX)', () => {
  it('usa el logger hijo de la petición (res.locals.log) para los errores 5xx', () => {
    const child = { error: vi.fn() };
    const { base } = run(new Error('boom'), { log: child });
    expect(child.error).toHaveBeenCalledOnce();
    expect(base.error).not.toHaveBeenCalled();
  });

  it('también para un AppError 5xx', () => {
    const child = { error: vi.fn() };
    const { res } = run(new AppError('caído', 503, 'SERVICE_UNAVAILABLE'), { log: child });
    expect(res.statusCode).toBe(503);
    expect(child.error).toHaveBeenCalledOnce();
  });

  it('si no hay logger hijo usa el base e incluye el requestId', () => {
    const { base } = run(new Error('boom'), { requestId: 'rid-9' });
    expect(base.error).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'rid-9' }),
      expect.any(String),
    );
  });
});

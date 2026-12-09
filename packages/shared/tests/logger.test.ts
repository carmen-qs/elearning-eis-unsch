import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';

// Redacción defensiva (spec 013, FR-029): aunque alguien registre las cabeceras o un objeto con contraseña,
// los valores sensibles no llegan a la salida.
function capture(): { lines: string[]; stream: Writable } {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { lines, stream };
}

describe('createLogger', () => {
  it('redacta authorization, cookie y contraseñas', () => {
    const { lines, stream } = capture();
    const log = createLogger('test', 'info', stream);

    log.info(
      {
        req: { headers: { authorization: 'Basic dXN1YXJpbzpzZWNyZXRv', cookie: 'rt=abc123' } },
        headers: { authorization: 'Bearer token-secreto' },
        password: 'clave-super-secreta',
        user: { password: 'otra-clave' },
      },
      'evento',
    );

    const out = lines.join('');
    expect(out).toContain('evento');
    expect(out).not.toContain('dXN1YXJpbzpzZWNyZXRv');
    expect(out).not.toContain('abc123');
    expect(out).not.toContain('token-secreto');
    expect(out).not.toContain('clave-super-secreta');
    expect(out).not.toContain('otra-clave');
    expect(out).toContain('[redactado]');
  });

  it('mantiene el resto de los campos', () => {
    const { lines, stream } = capture();
    createLogger('svc', 'info', stream).info({ requestId: 'r-1', status: 401 }, 'rechazo');
    const entry = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(entry).toMatchObject({ name: 'svc', requestId: 'r-1', status: 401, msg: 'rechazo' });
  });
});

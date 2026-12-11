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

  // Spec 015 (SC-007): firmas de URLs, llaves privadas y llaves de API nunca salen en los registros.
  it('borra firmas de URLs prefirmadas y de CloudFront, PEM privados y llaves de Groq', () => {
    const { lines, stream } = capture();
    const log = createLogger('test', 'info', stream);
    const s3url =
      'http://minio:9000/eis-videos/videos/abc/video?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAEJEMPLO%2F20261209&X-Amz-Signature=deadbeefcafe0123';
    const cfurl =
      'https://d1.cloudfront.net/videos/abc/video?Expires=1765300000&Signature=Zm9vYmFy~baz__&Key-Pair-Id=K2ABCDEF';
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0B\n-----END PRIVATE KEY-----';
    log.info(
      { url: s3url, nested: { list: [cfurl] }, privateKey: pem, apiKey: 'gsk_abcDEF123' },
      `subida ${s3url}`,
    );
    log.error({ err: new Error(`falló GET ${cfurl} con llave gsk_zzz999`) }, 'error');

    const out = lines.join('');
    for (const secret of [
      'deadbeefcafe0123',
      'AKIAEJEMPLO',
      'Zm9vYmFy',
      'K2ABCDEF',
      'MIIEvQIBADANBgkqhkiG9w0B',
      'gsk_abcDEF123',
      'gsk_zzz999',
    ]) {
      expect(out).not.toContain(secret);
    }
    // Lo que sirve para diagnosticar se mantiene
    expect(out).toContain('videos/abc/video');
    expect(out).toContain('falló GET');
  });
});

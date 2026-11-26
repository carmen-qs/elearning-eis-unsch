import { describe, expect, it } from 'vitest';
import { loginBody, refreshCookies } from '../../../src/http/schemas/session.js';
import { registerBody } from '../../../src/http/schemas/register.js';
import { validate } from '../../../src/http/middleware/validate.js';

function run(schemas: Parameters<typeof validate>[0], req: Record<string, unknown>) {
  return new Promise<unknown>((resolve) => {
    validate(schemas)(
      req as never,
      { locals: {} } as never,
      ((e?: unknown) => resolve(e)) as never,
    );
  });
}
const messagesOf = (err: unknown) =>
  ((err as { details: Array<{ motivo: string }> }).details ?? []).map((d) => d.motivo);

describe('validate: mensajes en español (FR-021)', () => {
  it('cuerpo ausente', async () => {
    const msgs = messagesOf(await run({ body: registerBody }, { body: undefined }));
    expect(msgs.length).toBeGreaterThan(0);
    for (const m of msgs) expect(m).not.toMatch(/Invalid input|expected|received/i);
  });

  it('tipos incorrectos en login y cookie', async () => {
    const a = messagesOf(
      await run({ body: loginBody }, { body: { email: 'a@b.pe', password: 'x', deviceName: 5 } }),
    );
    const b = messagesOf(await run({ cookies: refreshCookies }, { cookies: { refresh_token: 5 } }));
    for (const m of [...a, ...b]) expect(m).not.toMatch(/Invalid input|expected|received/i);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
  });

  it('el error es un 400 VALIDATION_ERROR', async () => {
    expect(await run({ body: loginBody }, { body: {} })).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  });

  it('los datos válidos pasan y reemplazan req.body (descarta campos extra)', async () => {
    const req: Record<string, unknown> = {
      body: { name: ' Ana ', email: 'a@b.pe', password: 'una-clave-larga', role: 'director' },
    };
    expect(await run({ body: registerBody }, req)).toBeUndefined();
    expect(req['body']).toEqual({ name: 'Ana', email: 'a@b.pe', password: 'una-clave-larga' });
  });
});

import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TranscriberError } from '../../../src/application/ports/index.js';
import { FakeTranscriber } from '../../../src/infrastructure/transcription/fake-transcriber.js';
import { GroqWhisperTranscriber } from '../../../src/infrastructure/transcription/groq-whisper.js';

const KEY = 'gsk_prueba_1234567890';
let server: Server;
let base: string;
let last: { headers: IncomingMessage['headers']; body: string; url: string } | null = null;
let reply: { status: number; body: unknown; headers?: Record<string, string> } = {
  status: 200,
  body: {},
};

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      last = {
        headers: req.headers,
        body: Buffer.concat(chunks).toString('latin1'),
        url: req.url ?? '',
      };
      res.writeHead(reply.status, { 'Content-Type': 'application/json', ...reply.headers });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/openai/v1`;
});
afterAll(() => new Promise((r) => server.close(r)));

const field = (body: string, name: string) =>
  new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(body)?.[1];

describe('GroqWhisperTranscriber', () => {
  const groq = () =>
    new GroqWhisperTranscriber({ apiKey: KEY, baseUrl: base, model: 'whisper-large-v3-turbo' });

  it('envía multipart con modelo, idioma y verbose_json; devuelve segmentos', async () => {
    reply = {
      status: 200,
      body: {
        text: 'Hola. Mundo.',
        segments: [
          { id: 0, start: 0, end: 1.5, text: ' Hola.' },
          { id: 1, start: 1.5, end: 3, text: ' Mundo.' },
        ],
      },
    };
    const segs = await groq().transcribe(new Uint8Array([1, 2, 3]), 'audio/ogg', 'es');
    expect(segs).toEqual([
      { start: 0, end: 1.5, text: ' Hola.' },
      { start: 1.5, end: 3, text: ' Mundo.' },
    ]);
    expect(last!.url).toBe('/openai/v1/audio/transcriptions');
    expect(last!.headers['authorization']).toBe(`Bearer ${KEY}`);
    expect(last!.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(field(last!.body, 'model')).toBe('whisper-large-v3-turbo');
    expect(field(last!.body, 'language')).toBe('es');
    expect(field(last!.body, 'response_format')).toBe('verbose_json');
    expect(last!.body).toContain('filename="parte.ogg"');
    expect(last!.body).not.toContain(KEY); // la llave solo viaja en la cabecera
  });

  it('429 con retry-after → TranscriberError con la espera; otros errores sin la llave', async () => {
    reply = {
      status: 429,
      body: { error: { message: 'Rate limit' } },
      headers: { 'retry-after': '37' },
    };
    const e = (await groq()
      .transcribe(new Uint8Array([1]), 'audio/ogg', 'es')
      .catch((x: unknown) => x)) as TranscriberError;
    expect(e).toBeInstanceOf(TranscriberError);
    expect(e).toMatchObject({ status: 429, retryAfterSeconds: 37 });
    reply = { status: 401, body: { error: { message: `Invalid API Key ${KEY}` } } };
    const u = (await groq()
      .transcribe(new Uint8Array([1]), 'audio/ogg', 'es')
      .catch((x: unknown) => x)) as Error;
    expect(u).toBeInstanceOf(TranscriberError);
    expect(`${u.message}${u.stack}`).not.toContain(KEY);
  });
});

describe('FakeTranscriber', () => {
  it('es determinista', async () => {
    const f = new FakeTranscriber();
    const a = await f.transcribe(new Uint8Array([1, 2]), 'audio/ogg', 'es');
    expect(a.length).toBeGreaterThan(0);
    expect(await f.transcribe(new Uint8Array([1, 2]), 'audio/ogg', 'es')).toEqual(a);
  });
});

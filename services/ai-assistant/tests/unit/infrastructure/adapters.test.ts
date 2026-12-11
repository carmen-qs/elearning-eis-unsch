import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CloudflareCaptionsClient } from '../../../src/infrastructure/captions/captions.js';
import {
  signStreamBody,
  verifyStreamSignature,
} from '../../../src/infrastructure/captions/webhook-signature.js';
import {
  EMBEDDING_DIMENSIONS,
  FakeEmbeddingProvider,
} from '../../../src/infrastructure/ai/fake-embeddings.js';
import {
  LlmProviderError,
  OpenAiCompatibleProvider,
} from '../../../src/infrastructure/ai/openai-compatible-llm.js';
import { loadConfig } from '../../../src/infrastructure/config.js';
import { toVectorLiteral } from '../../../src/infrastructure/prisma/repositories.js';

describe('FakeEmbeddingProvider', () => {
  it('384 dimensiones normalizadas; textos relacionados quedan más cerca', async () => {
    const e = new FakeEmbeddingProvider();
    const [a, b, c] = await e.embedPassages([
      'quicksort elige un pivote y divide el arreglo',
      'cocina peruana: ceviche con limón y cebolla',
      'el pivote de quicksort divide el arreglo',
    ]);
    expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(Math.hypot(...(a as number[]))).toBeCloseTo(1, 5);
    const cos = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * (y[i] as number), 0);
    expect(cos(a as number[], c as number[])).toBeGreaterThan(
      cos(a as number[], b as number[]) + 0.3,
    );
    expect(await e.embedQuery('Quicksort')).toHaveLength(EMBEDDING_DIMENSIONS);
  });
  it('toVectorLiteral valida dimensiones y números finitos', () => {
    expect(toVectorLiteral(new Array(384).fill(0.5)).startsWith('[0.5,')).toBe(true);
    expect(() => toVectorLiteral([1, 2])).toThrow();
    expect(() => toVectorLiteral(new Array(384).fill(Number.NaN))).toThrow();
  });
});

describe('OpenAiCompatibleProvider y Cloudflare (servidores HTTP simulados, sin credenciales reales)', () => {
  let server: Server;
  let base: string;
  let mode: 'ok' | 'error' | 'rate' | 'hang' | 'captions' | 'nocaptions' | 'cferror' = 'ok';
  let lastAuth = '';
  let lastBody: Record<string, unknown> = {};

  beforeAll(async () => {
    server = createServer((req, res) => {
      lastAuth = String(req.headers.authorization);
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.url?.includes('/captions/')) {
          if (mode === 'nocaptions') return void res.writeHead(404).end();
          if (mode === 'cferror') return void res.writeHead(500).end();
          return void res
            .writeHead(200, { 'Content-Type': 'text/vtt' })
            .end('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nhola\n');
        }
        lastBody = JSON.parse(Buffer.concat(chunks).toString() || '{}') as Record<string, unknown>;
        if (mode === 'error') return void res.writeHead(503).end();
        if (mode === 'rate')
          return void res.writeHead(429).end('{"error":"cuota agotada para clave-de-prueba"}');
        if (mode === 'hang') return;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const send = (o: unknown) => res.write(`data: ${JSON.stringify(o)}\n\n`);
        res.write(': keep-alive\n\n');
        send({ choices: [{ delta: { role: 'assistant' } }] });
        send({ choices: [{ delta: { content: 'Hola ' } }] });
        res.write('data: {no es json}\n\n');
        send({ choices: [{ delta: { content: 'mundo [00:05]' } }] });
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const collect = async (p: AsyncIterable<string>) => {
    let s = '';
    for await (const t of p) s += t;
    return s;
  };
  const llm = () =>
    new OpenAiCompatibleProvider({ baseUrl: base, apiKey: 'clave-de-prueba', model: 'modelo-x' });

  it('transmite los tokens, envía el modelo y la llave por cabecera, y salta líneas no JSON', async () => {
    mode = 'ok';
    expect(
      await collect(llm().stream({ system: 'S', user: 'U', signal: AbortSignal.timeout(2000) })),
    ).toBe('Hola mundo [00:05]');
    expect(lastAuth).toBe('Bearer clave-de-prueba');
    expect(lastBody).toMatchObject({ model: 'modelo-x', stream: true });
    expect((lastBody['messages'] as Array<{ role: string }>).map((m) => m.role)).toEqual([
      'system',
      'user',
    ]);
  });
  it('un 5xx o el tiempo agotado hacen fallar la llamada', async () => {
    mode = 'error';
    await expect(
      collect(llm().stream({ system: 'S', user: 'U', signal: AbortSignal.timeout(2000) })),
    ).rejects.toThrow(/503/);
    mode = 'hang';
    await expect(
      collect(llm().stream({ system: 'S', user: 'U', signal: AbortSignal.timeout(150) })),
    ).rejects.toThrow();
  });
  it('un 429 o un 5xx lanzan LlmProviderError con el código de estado y sin filtrar cuerpo ni llave', async () => {
    for (const [m, status] of [
      ['rate', 429],
      ['error', 503],
    ] as const) {
      mode = m;
      const err = await collect(
        llm().stream({ system: 'S', user: 'U', signal: AbortSignal.timeout(2000) }),
      ).catch((e: unknown) => e);
      expect(err, m).toBeInstanceOf(LlmProviderError);
      expect((err as LlmProviderError).status).toBe(status);
      expect((err as Error).message).not.toContain('clave-de-prueba');
      expect((err as Error).message).not.toContain('cuota');
    }
  });
  it('Cloudflare: VTT, 404 = pendiente, error = lanza', async () => {
    const cf = new CloudflareCaptionsClient({
      accountId: 'acc',
      apiToken: 'tok-prueba',
      language: 'es',
      baseUrl: base,
    });
    mode = 'captions';
    expect(await cf.fetchVtt('video12345678')).toContain('hola');
    expect(lastAuth).toBe('Bearer tok-prueba');
    mode = 'nocaptions';
    expect(await cf.fetchVtt('video12345678')).toBeNull();
    mode = 'cferror';
    await expect(cf.fetchVtt('video12345678')).rejects.toThrow(/500/);
  });
});

describe('firma del webhook de Stream', () => {
  const body = Buffer.from('{"uid":"abc"}');
  const now = new Date('2026-12-01T12:00:00Z');
  const t = Math.floor(now.getTime() / 1000);
  it('acepta una firma válida y reciente', () => {
    expect(
      verifyStreamSignature({ secret: 's3', header: signStreamBody('s3', t, body), body, now }),
    ).toBe(true);
  });
  it('rechaza secreto distinto, cuerpo alterado, cabecera ausente o mal formada y firmas viejas', () => {
    const header = signStreamBody('s3', t, body);
    expect(verifyStreamSignature({ secret: 'otro', header, body, now })).toBe(false);
    expect(
      verifyStreamSignature({ secret: 's3', header, body: Buffer.from('{"uid":"x"}'), now }),
    ).toBe(false);
    expect(verifyStreamSignature({ secret: 's3', header: undefined, body, now })).toBe(false);
    expect(verifyStreamSignature({ secret: 's3', header: 'basura', body, now })).toBe(false);
    expect(verifyStreamSignature({ secret: '', header, body, now })).toBe(false);
    expect(
      verifyStreamSignature({
        secret: 's3',
        header: signStreamBody('s3', t - 1000, body),
        body,
        now,
      }),
    ).toBe(false);
  });
});

describe('loadConfig', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@h/db',
    AUTH_JWKS_URL: 'http://a/j',
    CATALOG_BASE_URL: 'http://c/',
    INTERNAL_API_TOKEN: 'token-largo-123',
  };
  it('valores por defecto', () => {
    expect(loadConfig(base)).toMatchObject({
      port: 3006,
      minSimilarity: 0.3,
      messagesPerHour: 20,
      llm: { provider: 'fake', timeoutMs: 20_000 },
      embeddings: { provider: 'fake' },
    });
  });
  it('el umbral de similitud depende del modelo de embeddings y se puede fijar', () => {
    expect(loadConfig({ ...base, EMBEDDING_PROVIDER: 'local' }).minSimilarity).toBe(0.8);
    expect(
      loadConfig({ ...base, EMBEDDING_PROVIDER: 'local', MIN_SIMILARITY: '0.85' }).minSimilarity,
    ).toBe(0.85);
    expect(() => loadConfig({ ...base, MIN_SIMILARITY: '2' })).toThrow(/MIN_SIMILARITY/);
  });
  it('exige lo necesario según el proveedor y no revela valores', () => {
    expect(() => loadConfig({ ...base, LLM_PROVIDER: 'openai' })).toThrow(/LLM_BASE_URL/);
    expect(() => loadConfig({ ...base, CAPTIONS_PROVIDER: 'cloudflare' })).toThrow(
      /CLOUDFLARE_ACCOUNT_ID/,
    );
    expect(() => loadConfig({ ...base, INTERNAL_API_TOKEN: 'corto' })).toThrow(
      /INTERNAL_API_TOKEN/,
    );
    try {
      loadConfig({ ...base, LLM_PROVIDER: 'openai', LLM_API_KEY: 'secreto-xyz' });
    } catch (e) {
      expect((e as Error).message).not.toContain('secreto-xyz');
    }
  });
  it('los adaptadores falsos no se admiten en producción sin permiso', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/ALLOW_FAKE_AI/);
    expect(
      loadConfig({ ...base, NODE_ENV: 'production', ALLOW_FAKE_AI: 'true' }).llm.provider,
    ).toBe('fake');
  });
  it('subtítulos desde el bucket (spec 015): storage exige S3_BUCKET; groq exige su llave', () => {
    expect(() => loadConfig({ ...base, CAPTIONS_PROVIDER: 'storage' })).toThrow(/S3_BUCKET/);
    const env = {
      ...base,
      CAPTIONS_PROVIDER: 'storage',
      S3_BUCKET: 'eis-videos',
      S3_ENDPOINT: 'http://minio:9000',
      S3_FORCE_PATH_STYLE: 'true',
      S3_ACCESS_KEY_ID: 'clave',
      S3_SECRET_ACCESS_KEY: 'secreto-s3',
    };
    const c = loadConfig(env);
    expect(c.captions.provider).toBe('storage');
    expect(c.s3).toMatchObject({ bucket: 'eis-videos', forcePathStyle: true });
    expect(c.transcription).toEqual({
      provider: 'fake',
      apiKey: '',
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'whisper-large-v3-turbo',
    });
    expect(() => loadConfig({ ...env, TRANSCRIBER: 'groq' })).toThrow(/GROQ_API_KEY/);
    expect(
      loadConfig({ ...env, TRANSCRIBER: 'groq', GROQ_API_KEY: 'gsk_x' }).transcription.apiKey,
    ).toBe('gsk_x');
    // Si el LLM ya es Groq, reutiliza su llave
    expect(
      loadConfig({
        ...env,
        TRANSCRIBER: 'groq',
        LLM_PROVIDER: 'openai',
        LLM_BASE_URL: 'https://api.groq.com/openai/v1',
        LLM_MODEL: 'm',
        LLM_API_KEY: 'gsk_llm',
      }).transcription.apiKey,
    ).toBe('gsk_llm');
  });
  it('el transcriptor falso no se admite en producción sin permiso', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      EMBEDDING_PROVIDER: 'local',
      LLM_PROVIDER: 'openai',
      LLM_BASE_URL: 'https://x/v1',
      LLM_MODEL: 'm',
      CAPTIONS_PROVIDER: 'storage',
      S3_BUCKET: 'b',
    };
    expect(() => loadConfig(prod)).toThrow(/ALLOW_FAKE_AI/);
    expect(loadConfig({ ...prod, TRANSCRIBER: 'groq', GROQ_API_KEY: 'k' }).captions.provider).toBe(
      'storage',
    );
  });
});

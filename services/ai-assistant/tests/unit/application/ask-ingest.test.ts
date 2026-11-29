import { describe, expect, it } from 'vitest';
import { CircuitBreaker } from '../../../src/application/circuit-breaker.js';
import { DomainError } from '../../../src/domain/errors.js';
import { NOT_COVERED_MESSAGE, UNAVAILABLE_MESSAGE } from '../../../src/domain/prompt.js';
import type { AskEvent } from '../../../src/application/use-cases/ask-question.js';
import { IngestTranscriptUseCase } from '../../../src/application/use-cases/ingest-transcript.js';
import { FakeCaptionsClient } from '../../../src/infrastructure/captions/captions.js';
import { FakeEmbeddingProvider } from '../../../src/infrastructure/ai/fake-embeddings.js';
import { FakeClock, MemoryChunks, VTT, askSetup, silentLogger } from '../../support/fakes.js';

const collect = async (events: AsyncIterable<AskEvent>) => {
  const out: AskEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
};
const text = (events: AskEvent[]) =>
  events
    .filter((e) => e.type === 'token')
    .map((e) => (e as { text: string }).text)
    .join('');
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof DomainError ? e.code : 'other:' + String(e);
  }
};

describe('AskQuestionUseCase', () => {
  it('responde con tokens y citas estructuradas, guarda el mensaje y cachea', async () => {
    const s = await askSetup();
    const events = await collect(
      await s.ask.prepare({
        userId: s.userId,
        lessonId: s.lessonId,
        question: '¿Cómo funciona quicksort con el pivote?',
      }),
    );
    expect(text(events)).toContain('Según la clase');
    expect(text(events)).toMatch(/\[\d{2}:\d{2}\]/);
    const done = events.at(-1) as Extract<AskEvent, { type: 'done' }>;
    expect(done.cached).toBe(false);
    expect(done.citations.length).toBeGreaterThan(0);
    expect(done.citations[0]).toMatchObject({ label: expect.stringMatching(/^\d{2}:\d{2}$/) });
    expect(s.messages.saved).toHaveLength(1);
    expect(s.messages.saved[0]).toMatchObject({
      userId: s.userId,
      lessonId: s.lessonId,
      cached: false,
    });
    expect(s.cache.map.size).toBe(1);
    expect(s.llm.calls).toBe(1);
    // el prompt solo lleva fragmentos de esa clase
    expect(s.llm.lastRequest?.user).toContain('<fragmentos>');
  });

  it('la misma pregunta (otra forma de escribirla) sale de la caché sin llamar al LLM', async () => {
    const s = await askSetup();
    await collect(
      await s.ask.prepare({
        userId: s.userId,
        lessonId: s.lessonId,
        question: '¿Cómo funciona quicksort con el pivote?',
      }),
    );
    const events = await collect(
      await s.ask.prepare({
        userId: s.userId,
        lessonId: s.lessonId,
        question: '  cómo FUNCIONA quicksort con el  pivote ',
      }),
    );
    expect((events.at(-1) as { cached: boolean }).cached).toBe(true);
    expect(s.llm.calls).toBe(1);
    expect(s.messages.saved.map((m) => m.cached)).toEqual([false, true]);
  });

  it('un tema no tratado se responde sin llamar al LLM', async () => {
    const s = await askSetup();
    const events = await collect(
      await s.ask.prepare({
        userId: s.userId,
        lessonId: s.lessonId,
        question: 'receta del ceviche peruano con cebolla',
      }),
    );
    expect(text(events).trim()).toBe(NOT_COVERED_MESSAGE);
    expect((events.at(-1) as { citations: unknown[] }).citations).toEqual([]);
    expect(s.llm.calls).toBe(0);
    expect(s.cache.map.size).toBe(0);
  });

  it('rechaza antes de abrir el flujo: validación, clase sin transcripción, sin acceso, límite, servicios caídos', async () => {
    const s = await askSetup();
    const q = (over: Partial<{ userId: string; lessonId: string; question: string }> = {}) =>
      s.ask.prepare({
        userId: s.userId,
        lessonId: s.lessonId,
        question: 'quicksort pivote',
        ...over,
      });
    expect(await codeOf(q({ question: '   ' }))).toBe('VALIDATION_ERROR');
    expect(await codeOf(q({ question: 'x'.repeat(501) }))).toBe('VALIDATION_ERROR');
    expect(await codeOf(q({ lessonId: '99999999-9999-4999-8999-999999999999' }))).toBe(
      'ASSISTANT_NOT_READY',
    );
    expect(await codeOf(q({ userId: '44444444-4444-4444-8444-444444444444' }))).toBe('NO_ACCESS');
    s.access.down = true;
    expect(await codeOf(q())).toBe('SERVICE_UNAVAILABLE');
    s.access.down = false;
    s.limiter.limit = 0;
    const err = await q().catch((e) => e as DomainError);
    expect((err as DomainError).code).toBe('RATE_LIMITED');
    expect((err as DomainError).details).toEqual({ retryAfterSeconds: 1800 });
    expect((err as DomainError).message).toContain('30 min');
    expect(s.llm.calls).toBe(0);
  });

  it('el fallo, la respuesta vacía o el tiempo agotado del LLM salen como evento de error y no se cachean', async () => {
    for (const mode of ['fail', 'empty', 'hang', 'fail-midway'] as const) {
      const s = await askSetup();
      s.llm.mode = mode;
      const events = await collect(
        await s.ask.prepare({
          userId: s.userId,
          lessonId: s.lessonId,
          question: 'quicksort pivote',
        }),
      );
      const last = events.at(-1);
      expect(last, mode).toEqual({
        type: 'error',
        code: 'ASSISTANT_UNAVAILABLE',
        message: UNAVAILABLE_MESSAGE,
      });
      expect(s.cache.map.size, mode).toBe(0);
      expect(s.messages.saved, mode).toHaveLength(0);
    }
  });

  it('5 fallos seguidos abren el interruptor y responde sin esperar al proveedor; luego se recupera', async () => {
    const s = await askSetup();
    let t = 1_000;
    const breaker = new CircuitBreaker(5, 30_000, () => t);
    // reemplazo del interruptor por uno con reloj controlado
    const { AskQuestionUseCase } =
      await import('../../../src/application/use-cases/ask-question.js');
    const ask = new AskQuestionUseCase({
      chunks: s.chunks,
      access: s.access,
      limiter: s.limiter,
      cache: s.cache,
      embeddings: s.embeddings,
      llm: s.llm,
      messages: s.messages,
      breaker,
      clock: s.clock,
      logger: silentLogger,
      minSimilarity: 0.2,
      llmTimeoutMs: 200,
    });
    s.llm.mode = 'fail';
    for (let i = 0; i < 5; i++)
      await collect(
        await ask.prepare({ userId: s.userId, lessonId: s.lessonId, question: 'quicksort pivote' }),
      );
    expect(s.llm.calls).toBe(5);
    expect(breaker.isOpen).toBe(true);
    const events = await collect(
      await ask.prepare({ userId: s.userId, lessonId: s.lessonId, question: 'quicksort pivote' }),
    );
    expect(events.at(-1)?.type).toBe('error');
    expect(s.llm.calls).toBe(5); // no llamó
    t += 31_000;
    s.llm.mode = 'ok';
    const ok = await collect(
      await ask.prepare({ userId: s.userId, lessonId: s.lessonId, question: 'quicksort pivote' }),
    );
    expect(ok.at(-1)?.type).toBe('done');
    expect(breaker.isOpen).toBe(false);
  });

  it('si falla la recuperación (embeddings caídos) también degrada con aviso', async () => {
    const s = await askSetup();
    s.embeddings.embedQuery = async () => {
      throw new Error('modelo no cargó');
    };
    const events = await collect(
      await s.ask.prepare({ userId: s.userId, lessonId: s.lessonId, question: 'quicksort pivote' }),
    );
    expect(events.at(-1)?.type).toBe('error');
  });
});

describe('CircuitBreaker', () => {
  it('semiabierto deja pasar una sola prueba', () => {
    let t = 0;
    const b = new CircuitBreaker(2, 100, () => t);
    expect(b.allow()).toBe(true);
    b.failure();
    b.failure();
    expect(b.allow()).toBe(false);
    t = 150;
    expect(b.allow()).toBe(true); // prueba
    expect(b.allow()).toBe(false); // otras esperan
    b.failure();
    t = 400;
    expect(b.allow()).toBe(true);
    b.success();
    expect(b.allow()).toBe(true);
  });
});

describe('IngestTranscriptUseCase', () => {
  function setup() {
    const chunks = new MemoryChunks();
    const captions = new FakeCaptionsClient();
    const lessons = {
      byVideo: async (uid: string) =>
        uid === 'video12345678' ? { lessonId: 'L1', courseId: 'C1' } : null,
    };
    const ingest = new IngestTranscriptUseCase({
      captions,
      lessons,
      chunks,
      embeddings: new FakeEmbeddingProvider(),
      clock: new FakeClock(),
      logger: silentLogger,
    });
    return { chunks, captions, ingest };
  }
  it('ingiere, es idempotente por hash y reemplaza si el VTT cambia', async () => {
    const s = setup();
    s.captions.vtts.set('video12345678', VTT);
    expect(await s.ingest.executeByVideo('video12345678')).toBe('ingested');
    expect(s.chunks.chunks.get('L1')).toHaveLength(3);
    expect(await s.ingest.executeByVideo('video12345678')).toBe('unchanged');
    expect(s.chunks.replaced).toBe(1);
    s.captions.vtts.set('video12345678', VTT.replace('quicksort', 'mergesort'));
    expect(await s.ingest.executeByVideo('video12345678')).toBe('ingested');
    expect(s.chunks.replaced).toBe(2);
  });
  it('pendiente sin subtítulos, vacío sin cues, video desconocido; propaga el fallo del proveedor', async () => {
    const s = setup();
    expect(await s.ingest.executeByVideo('video12345678')).toBe('pending');
    s.captions.vtts.set('video12345678', 'WEBVTT\n\n');
    expect(await s.ingest.executeByVideo('video12345678')).toBe('empty');
    expect(await s.ingest.executeByVideo('otro-video-123')).toBe('unknown_video');
    s.captions.down = true;
    await expect(s.ingest.executeByVideo('video12345678')).rejects.toThrow();
  });
});

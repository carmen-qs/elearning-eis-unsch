import { describe, expect, it } from 'vitest';
import { CircuitBreaker } from '../../../src/application/circuit-breaker.js';
import { DomainError } from '../../../src/domain/errors.js';
import { NOT_COVERED_MESSAGE, UNAVAILABLE_MESSAGE } from '../../../src/domain/prompt.js';
import type { AskEvent } from '../../../src/application/use-cases/ask-question.js';
import { AskQuestionUseCase } from '../../../src/application/use-cases/ask-question.js';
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

  it('done.citations solo trae minutos reales citados en la respuesta (nunca uno inventado)', async () => {
    const s = await askSetup();
    s.llm.reply = 'Se usa el pivote [01:05] y además [59:59] según la clase.';
    const events = await collect(
      await s.ask.prepare({
        userId: s.userId,
        lessonId: s.lessonId,
        question: '¿Cómo funciona quicksort con el pivote?',
      }),
    );
    const done = events.at(-1) as { type: string; citations: Array<{ startSeconds: number }> };
    expect(done.type).toBe('done');
    expect(done.citations.map((c) => c.startSeconds)).toEqual([65]);
  });

  it('si el LLM responde «no se trató», la respuesta no lleva citas (aunque se recuperaron fragmentos)', async () => {
    const s = await askSetup();
    s.llm.reply = NOT_COVERED_MESSAGE;
    const events = await collect(
      await s.ask.prepare({
        userId: s.userId,
        lessonId: s.lessonId,
        question: '¿Cómo funciona quicksort con el pivote?',
      }),
    );
    expect(text(events)).toBe(NOT_COVERED_MESSAGE);
    expect(events.at(-1)).toMatchObject({ type: 'done', citations: [], cached: false });
    // La respuesta guardada para la caché tampoco trae citas.
    const again = await collect(
      await s.ask.prepare({
        userId: s.userId,
        lessonId: s.lessonId,
        question: '¿Cómo funciona quicksort con el pivote?',
      }),
    );
    expect(again.at(-1)).toMatchObject({ citations: [], cached: true });
  });

  it('la clave de caché incluye el modelo de lenguaje y el de embeddings: otro modelo no reutiliza respuestas', async () => {
    const s = await askSetup();
    const ask = (uc: AskQuestionUseCase) =>
      uc.prepare({
        userId: s.userId,
        lessonId: s.lessonId,
        question: '¿Cómo funciona quicksort con el pivote?',
      });
    await collect(await ask(s.ask));
    expect(s.llm.calls).toBe(1);
    // Otro modelo de lenguaje: no hay acierto de caché, se vuelve a preguntar al proveedor.
    const otroLlm = new AskQuestionUseCase({ ...s.deps, modelTag: 'otro-llm|fake-fnv-384' });
    const e1 = await collect(await ask(otroLlm));
    expect((e1.at(-1) as { cached: boolean }).cached).toBe(false);
    expect(s.llm.calls).toBe(2);
    // Otro modelo de embeddings: tampoco.
    const otroEmb = new AskQuestionUseCase({ ...s.deps, modelTag: 'fake-llm|otro-embeddings' });
    expect((await collect(await ask(otroEmb))).at(-1)).toMatchObject({ cached: false });
    expect(s.llm.calls).toBe(3);
    // Los mismos modelos sí reutilizan la respuesta guardada.
    const e2 = await collect(await ask(new AskQuestionUseCase({ ...s.deps })));
    expect((e2.at(-1) as { cached: boolean }).cached).toBe(true);
    expect(s.llm.calls).toBe(3);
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
    for (const mode of [
      'fail',
      'empty',
      'hang',
      'fail-midway',
      'rate-limit',
      'server-error',
    ] as const) {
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
  describe('re-ingesta al cambiar el modelo de embeddings (FR-006, FR-007)', () => {
    const uid = 'video12345678';
    const build = (modelId?: string) => {
      const s = setup();
      s.captions.vtts.set(uid, VTT);
      const embeddings = new FakeEmbeddingProvider(modelId);
      const embedCalls = { n: 0 };
      const orig = embeddings.embedPassages.bind(embeddings);
      embeddings.embedPassages = async (t: string[]) => {
        embedCalls.n++;
        return orig(t);
      };
      const ingest = new IngestTranscriptUseCase({
        captions: s.captions,
        lessons: { byVideo: async () => ({ lessonId: 'L1', courseId: 'C1' }) },
        chunks: s.chunks,
        embeddings,
        clock: new FakeClock(),
        logger: silentLogger,
      });
      return { ...s, ingest, embedCalls };
    };

    it('registra con qué modelo se calcularon los fragmentos', async () => {
      const s = build();
      await s.ingest.executeByVideo(uid);
      expect(s.chunks.transcripts.get('L1')?.embeddingModel).toBe('fake-fnv-384');
    });

    it('el mismo texto y el mismo modelo no recalculan nada', async () => {
      const s = build();
      expect(await s.ingest.executeByVideo(uid)).toBe('ingested');
      const calls = s.embedCalls.n;
      expect(await s.ingest.executeByVideo(uid)).toBe('unchanged');
      expect(s.embedCalls.n).toBe(calls);
      expect(s.chunks.replaced).toBe(1);
    });

    it('el mismo texto con OTRO modelo recalcula todos los fragmentos y lo registra', async () => {
      const first = build('modelo-viejo');
      await first.ingest.executeByVideo(uid);
      // Mismo almacenamiento, proveedor nuevo.
      const ingest2 = new IngestTranscriptUseCase({
        captions: first.captions,
        lessons: { byVideo: async () => ({ lessonId: 'L1', courseId: 'C1' }) },
        chunks: first.chunks,
        embeddings: new FakeEmbeddingProvider('modelo-nuevo'),
        clock: new FakeClock(),
        logger: silentLogger,
      });
      expect(await ingest2.executeByVideo(uid)).toBe('ingested');
      expect(first.chunks.replaced).toBe(2);
      expect(first.chunks.transcripts.get('L1')?.embeddingModel).toBe('modelo-nuevo');
      expect(await ingest2.executeByVideo(uid)).toBe('unchanged');
    });

    it('una clase ingestada antes de registrar el modelo (null) se re-ingesta', async () => {
      const s = build();
      await s.ingest.executeByVideo(uid);
      s.chunks.transcripts.get('L1')!.embeddingModel = null;
      expect(await s.ingest.executeByVideo(uid)).toBe('ingested');
      expect(s.chunks.transcripts.get('L1')?.embeddingModel).toBe('fake-fnv-384');
    });

    it('sin subtítulos sigue pendiente aunque cambie el modelo', async () => {
      const s = build('otro');
      s.captions.vtts.clear();
      expect(await s.ingest.executeByVideo(uid)).toBe('pending');
    });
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

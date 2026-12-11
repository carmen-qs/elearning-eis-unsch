import { CircuitBreaker } from '../../src/application/circuit-breaker.js';
import type {
  AccessStore,
  AnswerCache,
  CachedAnswer,
  ChatMessageInput,
  ChunkRepository,
  Clock,
  MessageRepository,
  RateLimiter,
  RetrievedChunk,
  StoredChunk,
} from '../../src/application/ports/index.js';
import { AskQuestionUseCase, type AskDeps } from '../../src/application/use-cases/ask-question.js';
import { FakeEmbeddingProvider } from '../../src/infrastructure/ai/fake-embeddings.js';
import { FakeLlmProvider } from '../../src/infrastructure/ai/fake-llm.js';

export class FakeClock implements Clock {
  constructor(public current = new Date('2026-12-01T12:00:00Z')) {}
  now() {
    return new Date(this.current);
  }
}
export const silentLogger = { info() {}, warn() {}, error() {} };

export class MemoryChunks implements ChunkRepository {
  transcripts = new Map<
    string,
    { courseId: string; sourceHash: string; embeddingModel: string | null }
  >();
  chunks = new Map<string, Array<StoredChunk & { id: string }>>();
  replaced = 0;
  async transcriptOf(lessonId: string) {
    return this.transcripts.get(lessonId) ?? null;
  }
  async replaceLesson(i: {
    lessonId: string;
    courseId: string;
    sourceHash: string;
    embeddingModel: string;
    chunks: StoredChunk[];
  }) {
    this.replaced++;
    this.transcripts.set(i.lessonId, {
      courseId: i.courseId,
      sourceHash: i.sourceHash,
      embeddingModel: i.embeddingModel,
    });
    this.chunks.set(
      i.lessonId,
      i.chunks.map((c, n) => ({ ...c, id: `${i.lessonId}-${n}` })),
    );
  }
  async removeLesson(lessonId: string) {
    this.transcripts.delete(lessonId);
    this.chunks.delete(lessonId);
  }
  async topK(lessonId: string, embedding: number[], k: number): Promise<RetrievedChunk[]> {
    const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);
    return (this.chunks.get(lessonId) ?? [])
      .map((c) => ({
        id: c.id,
        startSeconds: c.startSeconds,
        endSeconds: c.endSeconds,
        text: c.text,
        similarity: cos(embedding, c.embedding),
      }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, k);
  }
}

export class MemoryAccess implements AccessStore {
  granted = new Set<string>();
  down = false;
  async has(userId: string, courseId: string) {
    if (this.down) throw new Error('caído');
    return this.granted.has(`${userId}:${courseId}`);
  }
}

export class MemoryLimiter implements RateLimiter {
  count = 0;
  constructor(public limit = 20) {}
  async hit() {
    this.count++;
    return this.count <= this.limit
      ? { allowed: true, retryAfterSeconds: 0 }
      : { allowed: false, retryAfterSeconds: 1800 };
  }
}

export class MemoryCache implements AnswerCache {
  map = new Map<string, CachedAnswer>();
  async get(key: string) {
    return this.map.get(key) ?? null;
  }
  async set(key: string, v: CachedAnswer) {
    this.map.set(key, v);
  }
}

export class MemoryMessages implements MessageRepository {
  saved: ChatMessageInput[] = [];
  async save(m: ChatMessageInput) {
    this.saved.push(m);
  }
}

export const VTT = `WEBVTT

1
00:00:00.000 --> 00:00:20.000
Hoy vamos a estudiar los <c>algoritmos de ordenamiento</c> y su complejidad.

2
00:00:20.000 --> 00:01:05.000
El ordenamiento burbuja compara pares de elementos adyacentes e intercambia los que están desordenados.

3
00:01:05.000 --> 00:02:10.000
Quicksort elige un pivote y divide el arreglo en dos partes: menores y mayores que el pivote.

4
00:02:10.000 --> 00:03:00.000
La complejidad promedio de quicksort es n log n, pero en el peor caso es cuadrática.
`;

export async function askSetup() {
  const chunks = new MemoryChunks();
  const access = new MemoryAccess();
  const limiter = new MemoryLimiter();
  const cache = new MemoryCache();
  const messages = new MemoryMessages();
  const llm = new FakeLlmProvider();
  const embeddings = new FakeEmbeddingProvider();
  const breaker = new CircuitBreaker(5, 30_000);
  const clock = new FakeClock();
  const lessonId = '11111111-1111-4111-8111-111111111111';
  const courseId = '22222222-2222-4222-8222-222222222222';
  const userId = '33333333-3333-4333-8333-333333333333';
  const { parseVtt, chunkCues } = await import('../../src/domain/transcript.js');
  const parts = chunkCues(parseVtt(VTT));
  await chunks.replaceLesson({
    lessonId,
    courseId,
    sourceHash: 'h1',
    embeddingModel: embeddings.modelId,
    chunks: await Promise.all(
      parts.map(async (c) => ({
        ...c,
        embedding: (await embeddings.embedPassages([c.text]))[0] as number[],
      })),
    ),
  });
  access.granted.add(`${userId}:${courseId}`);
  const deps: AskDeps = {
    chunks,
    access,
    limiter,
    cache,
    embeddings,
    llm,
    messages,
    breaker,
    clock,
    logger: silentLogger,
    minSimilarity: 0.2,
    llmTimeoutMs: 500,
    modelTag: `fake-llm|${embeddings.modelId}`,
  };
  const ask = new AskQuestionUseCase(deps);
  return {
    deps,
    chunks,
    access,
    limiter,
    cache,
    messages,
    llm,
    embeddings,
    breaker,
    clock,
    ask,
    lessonId,
    courseId,
    userId,
  };
}

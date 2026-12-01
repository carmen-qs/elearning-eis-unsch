import type { JWTVerifyGetKey } from 'jose';
import {
  createAuthGuard,
  createLogger,
  createRedisClient,
  remoteJwks,
  type Logger,
  type Redis,
} from '@eis/shared';
import type { RequestHandler } from 'express';
import { CircuitBreaker } from './application/circuit-breaker.js';
import type {
  CaptionsClient,
  CourseOwners,
  EmbeddingProvider,
  LessonDirectory,
  LlmProvider,
} from './application/ports/index.js';
import { AskQuestionUseCase } from './application/use-cases/ask-question.js';
import { FrequentQuestionsUseCase } from './application/use-cases/frequent-questions.js';
import { HttpCourseOwners } from './infrastructure/catalog/http-course-owners.js';
import { PrismaQuestionStats } from './infrastructure/prisma/question-stats.js';
import { IngestTranscriptUseCase } from './application/use-cases/ingest-transcript.js';
import { FakeEmbeddingProvider } from './infrastructure/ai/fake-embeddings.js';
import { FakeLlmProvider } from './infrastructure/ai/fake-llm.js';
import { OpenAiCompatibleProvider } from './infrastructure/ai/openai-compatible-llm.js';
import { TransformersEmbeddingProvider } from './infrastructure/ai/transformers-embeddings.js';
import {
  CloudflareCaptionsClient,
  FakeCaptionsClient,
} from './infrastructure/captions/captions.js';
import { HttpLessonDirectory } from './infrastructure/catalog/http-lesson-directory.js';
import type { Clock } from './application/ports/index.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import type { Config } from './infrastructure/config.js';
import { createPrismaClient, type AiPrismaClient } from './infrastructure/prisma/client.js';
import { PurchaseEventsConsumer } from './infrastructure/prisma/purchase-events-consumer.js';
import {
  PrismaChunkRepository,
  PrismaEnrollmentReader,
  PrismaMessageRepository,
} from './infrastructure/prisma/repositories.js';
import { CachedAccessStore, accessKey } from './infrastructure/redis/access-store.js';
import { RedisAnswerCache } from './infrastructure/redis/answer-cache.js';
import { RedisSlidingWindowLimiter } from './infrastructure/redis/rate-limiter.js';
import type { AiRouteDeps } from './http/routes/ai.routes.js';

export interface Container {
  config: Config;
  logger: Logger;
  db: AiPrismaClient;
  redis: Redis;
  enrollmentConsumer: PurchaseEventsConsumer;
  deps: { routes: AiRouteDeps; ask: AskQuestionUseCase; ingest: IngestTranscriptUseCase };
  auth: { guard: RequestHandler };
  startBackground(): void;
  health(): Promise<void>;
  close(): Promise<void>;
}

export interface ContainerOverrides {
  jwks?: JWTVerifyGetKey;
  llm?: LlmProvider;
  embeddings?: EmbeddingProvider;
  captions?: CaptionsClient;
  lessons?: LessonDirectory;
  owners?: CourseOwners;
  breaker?: CircuitBreaker;
  clock?: Clock;
}

const HEALTH_TIMEOUT_MS = 1_500;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('sin respuesta a tiempo')), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export function buildContainer(config: Config, overrides: ContainerOverrides = {}): Container {
  const logger = createLogger('ai-assistant', config.logLevel);
  const clock: Clock = overrides.clock ?? new SystemClock();
  const db = createPrismaClient(config.databaseUrl);
  const redis = createRedisClient(config.redisUrl);

  const llm: LlmProvider =
    overrides.llm ??
    (config.llm.provider === 'openai'
      ? new OpenAiCompatibleProvider({
          baseUrl: config.llm.baseUrl,
          apiKey: config.llm.apiKey,
          model: config.llm.model,
        })
      : new FakeLlmProvider());
  const embeddings: EmbeddingProvider =
    overrides.embeddings ??
    (config.embeddings.provider === 'local'
      ? new TransformersEmbeddingProvider({
          model: config.embeddings.model,
          cacheDir: config.embeddings.cacheDir,
        })
      : new FakeEmbeddingProvider());
  const captions: CaptionsClient =
    overrides.captions ??
    (config.captions.provider === 'cloudflare'
      ? new CloudflareCaptionsClient({
          accountId: config.captions.accountId,
          apiToken: config.captions.apiToken,
          language: config.captions.language,
        })
      : new FakeCaptionsClient());
  const lessons =
    overrides.lessons ?? new HttpLessonDirectory(config.catalogBaseUrl, config.internalApiToken);

  const chunks = new PrismaChunkRepository(db);
  const access = new CachedAccessStore(redis, new PrismaEnrollmentReader(db));

  const ask = new AskQuestionUseCase({
    chunks,
    access,
    limiter: new RedisSlidingWindowLimiter(redis, config.messagesPerHour),
    cache: new RedisAnswerCache(redis),
    embeddings,
    llm,
    messages: new PrismaMessageRepository(db),
    breaker: overrides.breaker ?? new CircuitBreaker(5, 30_000),
    clock,
    logger,
    minSimilarity: config.minSimilarity,
    llmTimeoutMs: config.llm.timeoutMs,
    modelTag: `${config.llm.provider === 'openai' ? config.llm.model : 'fake-llm'}|${embeddings.modelId}`,
  });
  const ingest = new IngestTranscriptUseCase({
    captions,
    lessons,
    chunks,
    embeddings,
    clock,
    logger,
  });
  const frequent = new FrequentQuestionsUseCase({
    stats: new PrismaQuestionStats(db),
    owners:
      overrides.owners ?? new HttpCourseOwners(config.catalogBaseUrl, config.internalApiToken),
    clock,
  });
  const routes: AiRouteDeps = {
    ask,
    ingest,
    frequent,
    internalToken: config.internalApiToken,
    webhookSecret: config.captions.webhookSecret,
  };

  const enrollmentConsumer = new PurchaseEventsConsumer({
    redis: redis.duplicate(),
    db,
    logger,
    onApplied: async (userId, courseId) => void (await redis.del(accessKey(userId, courseId))),
  });
  const keys = overrides.jwks ?? remoteJwks(config.authJwksUrl);
  const guard = createAuthGuard({ keys, redis });

  return {
    config,
    logger,
    db,
    redis,
    enrollmentConsumer,
    deps: { routes, ask, ingest },
    auth: { guard },
    startBackground() {
      enrollmentConsumer.start();
    },
    async health() {
      await withTimeout(db.$queryRaw`SELECT 1`, HEALTH_TIMEOUT_MS);
      await withTimeout(redis.ping(), HEALTH_TIMEOUT_MS);
    },
    async close() {
      await enrollmentConsumer.stop();
      await db.$disconnect();
      await Promise.race([redis.quit(), new Promise((r) => setTimeout(r, 1000))]).catch(
        () => undefined,
      );
      redis.disconnect();
    },
  };
}

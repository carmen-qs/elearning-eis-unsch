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
  AudioExtractor,
  CaptionsClient,
  CaptionsStore,
  CourseOwners,
  EmbeddingProvider,
  LessonDirectory,
  LlmProvider,
  Transcriber,
} from './application/ports/index.js';
import { CaptionsAdminUseCase } from './application/use-cases/captions-admin.js';
import { TranscribeLessonUseCase } from './application/use-cases/transcribe-lesson.js';
import { TranscriptionWorker } from './infrastructure/jobs/transcription-worker.js';
import { FfmpegAudioExtractor } from './infrastructure/media/ffmpeg-audio-extractor.js';
import { PrismaCaptionsRepository } from './infrastructure/prisma/captions-repository.js';
import { CatalogEventsConsumer } from './infrastructure/redis/catalog-events-consumer.js';
import {
  RedisTranscriptionLock,
  RedisTranscriptionQuota,
} from './infrastructure/redis/transcription.js';
import { StorageCaptions } from './infrastructure/storage/storage-captions.js';
import { FakeTranscriber } from './infrastructure/transcription/fake-transcriber.js';
import { GroqWhisperTranscriber } from './infrastructure/transcription/groq-whisper.js';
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
  /** Spec 015: subtítulos propios (solo con `CAPTIONS_PROVIDER=storage`). */
  captions:
    | {
        repo: PrismaCaptionsRepository;
        transcribe: TranscribeLessonUseCase;
        worker: TranscriptionWorker;
        consumer: CatalogEventsConsumer;
      }
    | undefined;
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
  /** Spec 015 (pruebas): dueños de cursos no publicados, transcriptor, extractor y almacén de VTT. */
  captionOwners?: CourseOwners;
  transcriber?: Transcriber;
  extractor?: AudioExtractor;
  captionsStore?: CaptionsStore & CaptionsClient;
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
  const storage =
    config.captions.provider === 'storage'
      ? (overrides.captionsStore ?? (config.s3 ? new StorageCaptions(config.s3) : undefined))
      : undefined;
  const captions: CaptionsClient =
    overrides.captions ??
    storage ??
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
  let captionsJobs: Container['captions'];
  let captionsAdmin: CaptionsAdminUseCase | undefined;
  if (storage) {
    const repo = new PrismaCaptionsRepository(db);
    const transcribe = new TranscribeLessonUseCase({
      repo,
      store: storage,
      extractor: overrides.extractor ?? new FfmpegAudioExtractor(),
      transcriber:
        overrides.transcriber ??
        (config.transcription.provider === 'groq'
          ? new GroqWhisperTranscriber({
              apiKey: config.transcription.apiKey,
              baseUrl: config.transcription.baseUrl,
              model: config.transcription.model,
            })
          : new FakeTranscriber()),
      quota: new RedisTranscriptionQuota(redis),
      lock: new RedisTranscriptionLock(redis),
      ingest,
      clock,
      logger,
    });
    const worker = new TranscriptionWorker(transcribe, logger);
    const consumer = new CatalogEventsConsumer({
      redis: redis.duplicate(),
      deps: { repo, chunks, store: storage, clock },
      logger,
      onQueued: () => worker.kick(),
    });
    captionsJobs = { repo, transcribe, worker, consumer };
    captionsAdmin = new CaptionsAdminUseCase({
      repo,
      owners:
        overrides.captionOwners ??
        new HttpCourseOwners(config.catalogBaseUrl, config.internalApiToken, fetch, 3_000, true),
      clock,
    });
  }
  const routes: AiRouteDeps = {
    ask,
    ingest,
    frequent,
    captions: captionsAdmin,
    streamWebhook: config.captions.provider !== 'storage',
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
    captions: captionsJobs,
    auth: { guard },
    startBackground() {
      enrollmentConsumer.start();
      captionsJobs?.consumer.start();
      captionsJobs?.worker.start();
    },
    async health() {
      await withTimeout(db.$queryRaw`SELECT 1`, HEALTH_TIMEOUT_MS);
      await withTimeout(redis.ping(), HEALTH_TIMEOUT_MS);
    },
    async close() {
      await enrollmentConsumer.stop();
      await captionsJobs?.worker.stop();
      await captionsJobs?.consumer.stop();
      if (storage instanceof StorageCaptions) storage.close();
      await db.$disconnect();
      await Promise.race([redis.quit(), new Promise((r) => setTimeout(r, 1000))]).catch(
        () => undefined,
      );
      redis.disconnect();
    },
  };
}

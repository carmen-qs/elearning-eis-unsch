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
import type { OutlineSource, VideoSigner } from './application/ports/index.js';
import { CourseProgressUseCase } from './application/use-cases/course-progress.js';
import { TeacherCourseStatsUseCase, TopCoursesUseCase } from './application/use-cases/stats.js';
import { PrismaStatsReader } from './infrastructure/prisma/stats-reader.js';
import { FlushProgressUseCase } from './application/use-cases/flush-progress.js';
import { CompleteLessonUseCase } from './application/use-cases/complete-lesson.js';
import { HeartbeatUseCase } from './application/use-cases/heartbeat.js';
import { PlaybackUseCase } from './application/use-cases/playback.js';
import { HttpOutlineSource } from './infrastructure/catalog/http-outline-source.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import type { Config } from './infrastructure/config.js';
import { PeriodicJob } from './infrastructure/jobs/periodic.js';
import { OutboxRelay } from './infrastructure/outbox/outbox-relay.js';
import { PrismaOutbox } from './infrastructure/outbox/prisma-outbox.js';
import { createPrismaClient, type ProgressPrismaClient } from './infrastructure/prisma/client.js';
import { PurchaseEventsConsumer } from './infrastructure/prisma/purchase-events-consumer.js';
import { PrismaProgressReader, PrismaUnitOfWork } from './infrastructure/prisma/unit-of-work.js';
import { CachedAccessStore, accessKey } from './infrastructure/redis/access-store.js';
import { RedisStreamEventPublisher } from './infrastructure/redis/event-publisher.js';
import { RedisHeartbeatStore } from './infrastructure/redis/heartbeat-store.js';
import { CloudflareStreamSigner } from './infrastructure/video/cloudflare-signer.js';
import { CloudFrontVideoSigner } from './infrastructure/video/cloudfront-signer.js';
import { FakeVideoSigner } from './infrastructure/video/fake-signer.js';
import { S3PresignVideoSigner } from './infrastructure/video/s3-presign-signer.js';
import type { ProgressRouteDeps } from './http/routes/progress.routes.js';

export interface Container {
  config: Config;
  logger: Logger;
  db: ProgressPrismaClient;
  redis: Redis;
  relay: OutboxRelay;
  enrollmentConsumer: PurchaseEventsConsumer;
  deps: { routes: ProgressRouteDeps; flush: FlushProgressUseCase };
  auth: { guard: RequestHandler };
  startBackground(): void;
  health(): Promise<void>;
  close(): Promise<void>;
}

export interface ContainerOverrides {
  jwks?: JWTVerifyGetKey;
  outlines?: OutlineSource;
  signer?: VideoSigner;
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
  const logger = createLogger('progress', config.logLevel);
  const clock = new SystemClock();
  const db = createPrismaClient(config.databaseUrl);
  const redis = createRedisClient(config.redisUrl);

  const s3Signer =
    !overrides.signer && config.videoSigner === 's3' && config.s3
      ? new S3PresignVideoSigner(config.s3)
      : undefined;
  const signer: VideoSigner =
    overrides.signer ??
    s3Signer ??
    (config.videoSigner === 'cloudfront' && config.cloudfront
      ? new CloudFrontVideoSigner(config.cloudfront)
      : config.videoSigner === 'cloudflare'
        ? new CloudflareStreamSigner({
            customerCode: config.cloudflare.customerCode,
            keyId: config.cloudflare.keyId,
            privateKey: config.cloudflare.privateKey,
          })
        : new FakeVideoSigner());
  const outlines =
    overrides.outlines ??
    new HttpOutlineSource(config.catalogBaseUrl, config.internalApiToken, redis, logger);
  const reader = new PrismaProgressReader(db);
  const uow = new PrismaUnitOfWork(db);
  const heartbeats = new RedisHeartbeatStore(redis);
  const access = new CachedAccessStore(redis, reader);

  const relay = new OutboxRelay({
    store: new PrismaOutbox(db),
    events: new RedisStreamEventPublisher(redis),
    logger,
    clock,
  });
  const kick = () => relay.kick();

  const enrollmentConsumer = new PurchaseEventsConsumer({
    redis: redis.duplicate(),
    db,
    logger,
    onApplied: async (userId, courseId) => {
      await redis.del(accessKey(userId, courseId));
    },
  });

  const flush = new FlushProgressUseCase({ uow, heartbeats, outlines, clock, logger, kick });
  const routes: ProgressRouteDeps = {
    playback: new PlaybackUseCase({
      access,
      outlines,
      signer,
      reader,
      heartbeats,
      clock,
      ttlSeconds: config.playbackTtlSeconds,
    }),
    heartbeat: new HeartbeatUseCase({ access, outlines, heartbeats, clock }),
    complete: new CompleteLessonUseCase({ access, outlines, heartbeats, clock }),
    course: new CourseProgressUseCase({ access, outlines, reader, heartbeats, clock }),
    stats: new TeacherCourseStatsUseCase({ stats: new PrismaStatsReader(db), outlines, clock }),
    top: new TopCoursesUseCase({ stats: new PrismaStatsReader(db), outlines, clock }),
  };

  const keys = overrides.jwks ?? remoteJwks(config.authJwksUrl);
  const guard = createAuthGuard({ keys, redis });

  const jobs = [
    new PeriodicJob('volcado', config.flushIntervalMs, () => flush.execute(), logger),
    new PeriodicJob(
      'particiones',
      config.partitionIntervalMs,
      () => db.$queryRaw`SELECT progress.ensure_event_partitions(3)`,
      logger,
    ),
  ];

  return {
    config,
    logger,
    db,
    redis,
    relay,
    enrollmentConsumer,
    deps: { routes, flush },
    auth: { guard },
    startBackground() {
      relay.start();
      enrollmentConsumer.start();
      for (const j of jobs) j.start();
    },
    async health() {
      await withTimeout(db.$queryRaw`SELECT 1`, HEALTH_TIMEOUT_MS);
      await withTimeout(redis.ping(), HEALTH_TIMEOUT_MS);
    },
    async close() {
      await Promise.all(jobs.map((j) => j.stop()));
      await relay.stop();
      await enrollmentConsumer.stop();
      s3Signer?.close();
      await db.$disconnect();
      await Promise.race([redis.quit(), new Promise((r) => setTimeout(r, 1000))]).catch(
        () => undefined,
      );
      redis.disconnect();
    },
  };
}

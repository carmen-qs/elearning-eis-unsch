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
import { randomUUID } from 'node:crypto';
import { HttpTeacherDirectory } from './infrastructure/auth/http-teacher-directory.js';
import type { DirectorDeps } from './application/use-cases/director/deps.js';
import type { ReviewDeps } from './application/use-cases/reviews/deps.js';
import type { TeacherDeps } from './application/use-cases/teacher/deps.js';
import { randomSuffix } from './domain/slug.js';
import type { PublicDeps } from './application/use-cases/public/index.js';
import { ReadThroughCache } from './application/use-cases/cached.js';
import type { CdnPurger } from './application/ports/cdn-purger.js';
import type { CacheInvalidator } from './application/ports/cache-invalidator.js';
import type { EventPublisher } from './application/ports/event-publisher.js';
import type { OutboxStore } from './application/ports/outbox.js';
import { LogCdnPurger, NoopCdnPurger } from './infrastructure/cdn/purgers.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import type { Config } from './infrastructure/config.js';
import { OutboxRelay } from './infrastructure/outbox/outbox-relay.js';
import {
  RedisEnrollmentChecker,
  InMemoryEnrollmentChecker,
} from './infrastructure/enrollment/enrollment-checkers.js';
import { PrismaCatalogReadModel } from './infrastructure/prisma/catalog-read-model.js';
import { ProjectedEnrollmentChecker } from './infrastructure/enrollment/projected-enrollment-checker.js';
import { PurchaseEventsConsumer } from './infrastructure/enrollment/purchase-events-consumer.js';
import { PrismaLessonVideoStore } from './infrastructure/prisma/lesson-video-store.js';
import { PrismaOutbox } from './infrastructure/outbox/prisma-outbox.js';
import {
  createPrismaClients,
  disconnectClients,
  type CatalogPrismaClient,
  type Clients,
} from './infrastructure/prisma/client.js';
import { PrismaCourseReader } from './infrastructure/prisma/course-reader.js';
import { PrismaUnitOfWork } from './infrastructure/prisma/unit-of-work.js';
import { prepareDraftLesson } from './application/use-cases/teacher/live-draft.js';
import { ReadExecutor } from './infrastructure/prisma/read-executor.js';
import { RedisCatalogCache } from './infrastructure/redis/catalog-cache.js';
import { RedisCacheInvalidator } from './infrastructure/redis/cache-invalidator.js';
import { RedisStreamEventPublisher } from './infrastructure/redis/event-publisher.js';
import type { VideoDeps } from './application/use-cases/video/upload.js';
import type { VideoStorage } from './application/ports/video-storage.js';
import { S3VideoStorage } from './infrastructure/storage/s3-video-storage.js';
import { MediaInfoProbe } from './infrastructure/media/mediainfo-probe.js';
import { PrismaLessonVideoRepository } from './infrastructure/prisma/lesson-video-repository.js';
import { VideoJobs } from './infrastructure/jobs/video-jobs.js';

/** Raíz de composición: único lugar donde se conectan puertos con adaptadores reales. */
export interface Container {
  config: Config;
  logger: Logger;
  db: Clients<CatalogPrismaClient>;
  /** Lecturas públicas: réplica con respaldo al primario. */
  reads: ReadExecutor<CatalogPrismaClient>;
  /** Dependencias de la lectura pública (modelo de lectura, caché del origen y reloj). */
  publicDeps: PublicDeps;
  /** Gestión de cursos por el docente (US2). */
  teacherDeps: TeacherDeps;
  /** Autorización por la Dirección y categorías (US3). */
  directorDeps: DirectorDeps;
  /** Reseñas de estudiantes inscritos (US4). */
  reviewDeps: ReviewDeps;
  /** Video por clase y temario interno (spec 004). */
  lessonVideos: PrismaLessonVideoStore;
  /** Subida directa de video (spec 015). */
  videoDeps: VideoDeps;
  /** Validación y limpieza de videos; solo con `VIDEO_STORAGE=s3`. */
  videoJobs: VideoJobs | undefined;
  redis: Redis;
  outbox: OutboxStore;
  invalidator: CacheInvalidator;
  events: EventPublisher;
  purger: CdnPurger;
  relay: OutboxRelay;
  /** Consumidor de `purchase:events`; solo existe con `ENROLLMENT_CHECKER=projected`. */
  enrollmentConsumer: PurchaseEventsConsumer | undefined;
  auth: { guard: RequestHandler };
  /** Comprueba PostgreSQL y Redis (GET /health). Rechaza si alguno no responde a tiempo. */
  health(): Promise<void>;
  close(): Promise<void>;
}

export interface ContainerOverrides {
  /** Pruebas: claves públicas locales en lugar del JWKS remoto de `auth`. */
  jwks?: JWTVerifyGetKey;
  /** Pruebas: purgador del borde en lugar del configurado. */
  purger?: CdnPurger;
  /** Pruebas: trabajos de video más frecuentes. */
  videoJobs?: { validateEveryMs?: number; cleanupEveryMs?: number };
}

/** Con la opción Stream no hay almacenamiento propio: las rutas de subida responden 409 antes de llegar aquí. */
const noStorage = (): never => {
  throw new Error('VIDEO_STORAGE no es s3');
};
const unavailableStorage: VideoStorage = {
  presignPut: noStorage,
  createMultipart: noStorage,
  presignPart: noStorage,
  listParts: noStorage,
  completeMultipart: noStorage,
  head: noStorage,
  readRange: noStorage,
  deleteVideo: noStorage,
};

const HEALTH_TIMEOUT_MS = 1_500;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('sin respuesta a tiempo')), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export function buildContainer(config: Config, overrides: ContainerOverrides = {}): Container {
  const logger = createLogger('catalog', config.logLevel);
  const clock = new SystemClock();
  const db = createPrismaClients({
    primaryUrl: config.databaseUrl,
    replicaUrl: config.databaseReplicaUrl,
  });
  const reads = new ReadExecutor(db, { logger });
  const redis = createRedisClient(config.redisUrl);

  const publicDeps: PublicDeps = {
    reads: new PrismaCatalogReadModel(reads),
    cache: new ReadThroughCache({
      cache: new RedisCatalogCache(redis),
      logger,
      ttlSeconds: config.cacheTtlSeconds,
    }),
    clock,
  };

  const outbox = new PrismaOutbox(db);
  const invalidator = new RedisCacheInvalidator(redis);
  const events = new RedisStreamEventPublisher(redis);
  const purger: CdnPurger =
    overrides.purger ??
    (config.cdn.purger === 'noop' ? new NoopCdnPurger() : new LogCdnPurger(logger));
  const relay = new OutboxRelay({
    store: outbox,
    invalidator,
    purger,
    events,
    logger,
    clock,
    publicBaseUrl: config.publicBaseUrl,
    purgeMode: config.cdn.mode,
  });

  const teacherDeps: TeacherDeps = {
    uow: new PrismaUnitOfWork(db),
    reader: new PrismaCourseReader(db),
    enrollments:
      config.enrollmentChecker === 'projected'
        ? new ProjectedEnrollmentChecker(reads, clock)
        : config.enrollmentChecker === 'fake'
          ? new InMemoryEnrollmentChecker()
          : new RedisEnrollmentChecker(redis),
    clock,
    newId: randomUUID,
    newSuffix: () => randomSuffix(),
    // Justo tras confirmar una escritura, el relé procesa el outbox sin esperar al sondeo.
    kick: () => relay.kick(),
  };

  const directorDeps: DirectorDeps = {
    uow: teacherDeps.uow,
    reader: teacherDeps.reader,
    clock,
    newId: randomUUID,
    kick: teacherDeps.kick,
    teachers: new HttpTeacherDirectory(config.authBaseUrl, config.internalApiToken ?? ''),
  };

  const reviewDeps: ReviewDeps = {
    uow: teacherDeps.uow,
    reader: teacherDeps.reader,
    enrollments: teacherDeps.enrollments,
    clock,
    newId: randomUUID,
    kick: teacherDeps.kick,
  };

  // Proyección de inscripciones: conexión Redis propia (XREADGROUP BLOCK bloquea su conexión).
  const enrollmentConsumer =
    config.enrollmentChecker === 'projected'
      ? new PurchaseEventsConsumer({ redis: redis.duplicate(), db: db.write, logger })
      : undefined;

  // Spec 015: video propio en S3/MinIO.
  const s3 = config.video.s3 ? new S3VideoStorage(config.video.s3) : undefined;
  const probe = s3 ? new MediaInfoProbe() : undefined;
  const videoRepo = new PrismaLessonVideoRepository(db);
  const videoJobs =
    s3 && probe
      ? new VideoJobs(
          {
            repo: videoRepo,
            storage: s3,
            probe,
            clock,
            logger,
            maxSeconds: config.video.maxSeconds,
            leaseMs: 5 * 60_000,
            kick: () => relay.kick(),
          },
          overrides.videoJobs,
        )
      : undefined;
  const videoDeps: VideoDeps = {
    repo: videoRepo,
    storage: s3 ?? unavailableStorage,
    clock,
    newVideoId: () => randomUUID().replace(/-/g, ''),
    limits: { maxBytes: config.video.maxBytes, maxSeconds: config.video.maxSeconds },
    presignTtlSeconds: 3_600,
    kick: () => relay.kick(),
    kickValidation: () => videoJobs?.kickValidation(),
    drafts: { prepare: (i) => prepareDraftLesson(teacherDeps.uow, clock, i) },
  };

  // Rutas autenticadas: JWKS de `auth` (caché local de 10 min) y sesión viva en Redis (ADR-013).
  const keys = overrides.jwks ?? remoteJwks(config.authJwksUrl);
  const guard = createAuthGuard({ keys, redis });

  return {
    config,
    logger,
    db,
    reads,
    publicDeps,
    teacherDeps,
    directorDeps,
    reviewDeps,
    lessonVideos: new PrismaLessonVideoStore(db, reads),
    videoDeps,
    videoJobs,
    redis,
    outbox,
    invalidator,
    events,
    purger,
    relay,
    enrollmentConsumer,
    auth: { guard },
    async health() {
      await withTimeout(db.write.$queryRaw`SELECT 1`, HEALTH_TIMEOUT_MS);
      await withTimeout(redis.ping(), HEALTH_TIMEOUT_MS);
    },
    async close() {
      await videoJobs?.stop();
      await relay.stop();
      s3?.close();
      probe?.close();
      await enrollmentConsumer?.stop();
      await disconnectClients(db);
      await Promise.race([redis.quit(), new Promise((r) => setTimeout(r, 1000))]).catch(
        () => undefined,
      );
      redis.disconnect();
    },
  };
}

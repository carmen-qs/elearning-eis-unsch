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
import type {
  CourseDirectory,
  PdfRenderer,
  PdfStorage,
  UserDirectory,
} from './application/ports/index.js';
import { IssueCertificateUseCase } from './application/use-cases/issue-certificate.js';
import {
  DownloadCertificateUseCase,
  ListMyCertificatesUseCase,
  VerifyCertificateUseCase,
} from './application/use-cases/queries.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import type { Config } from './infrastructure/config.js';
import {
  HttpCourseDirectory,
  HttpUserDirectory,
} from './infrastructure/directory/http-directories.js';
import { OutboxRelay } from './infrastructure/outbox/outbox-relay.js';
import { PrismaOutbox } from './infrastructure/outbox/prisma-outbox.js';
import { PdfLibRenderer } from './infrastructure/pdf/pdf-lib-renderer.js';
import { DatabasePdfStorage, DiskPdfStorage } from './infrastructure/pdf/pdf-storage.js';
import { RandomCodeGenerator } from './infrastructure/pdf/random-code-generator.js';
import {
  createPrismaClient,
  type CertificatePrismaClient,
} from './infrastructure/prisma/client.js';
import { PrismaCertificateReader, PrismaUnitOfWork } from './infrastructure/prisma/repository.js';
import { CourseCompletedConsumer } from './infrastructure/redis/course-completed-consumer.js';
import { RedisStreamEventPublisher } from './infrastructure/redis/event-publisher.js';
import type { CertificateRouteDeps } from './http/routes/certificates.routes.js';

export interface Container {
  config: Config;
  logger: Logger;
  db: CertificatePrismaClient;
  redis: Redis;
  relay: OutboxRelay;
  consumer: CourseCompletedConsumer;
  deps: { routes: CertificateRouteDeps; issue: IssueCertificateUseCase };
  auth: { guard: RequestHandler };
  startBackground(): void;
  health(): Promise<void>;
  close(): Promise<void>;
}

export interface ContainerOverrides {
  jwks?: JWTVerifyGetKey;
  users?: UserDirectory;
  courses?: CourseDirectory;
  renderer?: PdfRenderer;
  storage?: PdfStorage;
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
  const logger = createLogger('certificate', config.logLevel);
  const clock = new SystemClock();
  const db = createPrismaClient(config.databaseUrl);
  const redis = createRedisClient(config.redisUrl);

  const storage =
    overrides.storage ??
    (config.pdfStorage === 'disk' ? new DiskPdfStorage(config.pdfDir) : new DatabasePdfStorage(db));
  const reader = new PrismaCertificateReader(db);
  const uow = new PrismaUnitOfWork(db);
  const relay = new OutboxRelay({
    store: new PrismaOutbox(db),
    events: new RedisStreamEventPublisher(redis),
    logger,
    clock,
  });

  const issue = new IssueCertificateUseCase({
    uow,
    reader,
    users: overrides.users ?? new HttpUserDirectory(config.authBaseUrl, config.internalApiToken),
    courses:
      overrides.courses ?? new HttpCourseDirectory(config.catalogBaseUrl, config.internalApiToken),
    renderer: overrides.renderer ?? new PdfLibRenderer(),
    storage,
    codes: new RandomCodeGenerator(),
    clock,
    logger,
    verifyBaseUrl: config.publicWebUrl,
    kick: () => relay.kick(),
  });
  const consumer = new CourseCompletedConsumer({
    redis: redis.duplicate(),
    issue,
    logger,
    blockMs: config.consumerBlockMs,
  });

  const routes: CertificateRouteDeps = {
    verify: new VerifyCertificateUseCase({ reader }),
    list: new ListMyCertificatesUseCase({ reader }),
    download: new DownloadCertificateUseCase({ reader, storage }),
  };
  const keys = overrides.jwks ?? remoteJwks(config.authJwksUrl);
  const guard = createAuthGuard({ keys, redis });

  return {
    config,
    logger,
    db,
    redis,
    relay,
    consumer,
    deps: { routes, issue },
    auth: { guard },
    startBackground() {
      relay.start();
      consumer.start();
    },
    async health() {
      await withTimeout(db.$queryRaw`SELECT 1`, HEALTH_TIMEOUT_MS);
      await withTimeout(redis.ping(), HEALTH_TIMEOUT_MS);
    },
    async close() {
      await relay.stop();
      await consumer.stop();
      await db.$disconnect();
      await Promise.race([redis.quit(), new Promise((r) => setTimeout(r, 1000))]).catch(
        () => undefined,
      );
      redis.disconnect();
    },
  };
}

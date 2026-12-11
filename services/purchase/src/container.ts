import type { JWTVerifyGetKey } from 'jose';
import type { ComplaintRouteDeps } from './http/routes/complaints.routes.js';
import { FileComplaintUseCase, ListComplaintsUseCase } from './application/use-cases/complaints.js';
import { PrismaComplaintReader } from './infrastructure/prisma/complaint-reader.js';
import {
  createAuthGuard,
  createLogger,
  createRedisClient,
  remoteJwks,
  type Logger,
  type Redis,
} from '@eis/shared';
import type { RequestHandler } from 'express';
import type { PaymentGateway } from './application/ports/index.js';
import {
  CreateCouponUseCase,
  DeactivateCouponUseCase,
  ListCouponsUseCase,
  QuoteUseCase,
} from './application/use-cases/coupons.js';
import {
  EnrollFreeUseCase,
  ExpireFreeEnrollmentsUseCase,
} from './application/use-cases/enroll-free.js';
import { PurchaseCourseUseCase } from './application/use-cases/purchase-course.js';
import {
  GetMyAccessUseCase,
  GetMyPurchaseUseCase,
  ListMyEnrollmentsUseCase,
  ListMyPurchasesUseCase,
} from './application/use-cases/queries.js';
import { GetMetricsUseCase } from './application/use-cases/get-metrics.js';
import { ConfirmThreeDsUseCase } from './application/use-cases/confirm-3ds.js';
import { ResolvePaymentUseCase } from './application/use-cases/resolve-payment.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import { HttpCourseDirectory } from './infrastructure/catalog/http-course-directory.js';
import type { Config } from './infrastructure/config.js';
import { CulqiGateway } from './infrastructure/gateway/culqi-gateway.js';
import { FakePaymentGateway } from './infrastructure/gateway/fake-gateway.js';
import { PeriodicJob } from './infrastructure/jobs/periodic.js';
import { OutboxRelay } from './infrastructure/outbox/outbox-relay.js';
import { PrismaOutbox } from './infrastructure/outbox/prisma-outbox.js';
import { createPrismaClient, type PurchasePrismaClient } from './infrastructure/prisma/client.js';
import { PrismaMetricsReader } from './infrastructure/prisma/metrics-reader.js';
import { PrismaPurchaseReader } from './infrastructure/prisma/purchase-reader.js';
import { PrismaUnitOfWork } from './infrastructure/prisma/unit-of-work.js';
import { RedisStreamEventPublisher } from './infrastructure/redis/event-publisher.js';
import { RedisIdempotencyStore } from './infrastructure/redis/idempotency-store.js';
import { RedisRateLimiter } from './infrastructure/redis/rate-limiter.js';
import type { CouponRouteDeps } from './http/routes/coupons.routes.js';
import type { EnrollmentRouteDeps } from './http/routes/enrollments.routes.js';
import type { PurchaseRouteDeps } from './http/routes/purchase.routes.js';
import type { CourseDirectory } from './application/ports/index.js';

export interface Container {
  config: Config;
  logger: Logger;
  db: PurchasePrismaClient;
  redis: Redis;
  gateway: PaymentGateway;
  relay: OutboxRelay;
  deps: {
    purchaseRoutes: PurchaseRouteDeps;
    enrollmentRoutes: EnrollmentRouteDeps;
    couponRoutes: CouponRouteDeps;
    complaintRoutes: ComplaintRouteDeps;
    metrics: GetMetricsUseCase;
    resolve: ResolvePaymentUseCase;
    expire: ExpireFreeEnrollmentsUseCase;
  };
  auth: { guard: RequestHandler };
  /** Arranca el relé y los trabajos periódicos (reconciliador y vencimiento). */
  startBackground(): void;
  health(): Promise<void>;
  close(): Promise<void>;
}

export interface ContainerOverrides {
  jwks?: JWTVerifyGetKey;
  gateway?: PaymentGateway;
  courses?: CourseDirectory;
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
  const logger = createLogger('purchase', config.logLevel);
  const clock = new SystemClock();
  const db = createPrismaClient(config.databaseUrl);
  const redis = createRedisClient(config.redisUrl);

  const gateway: PaymentGateway =
    overrides.gateway ??
    (config.gateway === 'culqi'
      ? new CulqiGateway({
          secretKey: config.culqi.secretKey,
          publicKey: config.culqi.publicKey,
          apiUrl: config.culqi.apiUrl,
        })
      : new FakePaymentGateway(config.webhookSecret || undefined));

  const uow = new PrismaUnitOfWork(db);
  const reader = new PrismaPurchaseReader(db);
  const courses =
    overrides.courses ?? new HttpCourseDirectory(config.catalogBaseUrl, redis, logger);
  const relay = new OutboxRelay({
    store: new PrismaOutbox(db),
    events: new RedisStreamEventPublisher(redis),
    logger,
    clock,
  });
  const kick = () => relay.kick();

  const resolve = new ResolvePaymentUseCase({ uow, reader, gateway, clock, logger, kick });
  const expire = new ExpireFreeEnrollmentsUseCase({ uow, clock, logger, kick });
  const rateLimiter = new RedisRateLimiter(redis, config.rateLimit);
  const couponDeps = { uow, reader, courses, clock, rateLimiter };

  const deps: Container['deps'] = {
    purchaseRoutes: {
      purchase: new PurchaseCourseUseCase({
        uow,
        courses,
        gateway,
        idempotency: new RedisIdempotencyStore(redis),
        rateLimiter,
        clock,
        logger,
        kick,
      }),
      quote: new QuoteUseCase(couponDeps),
      list: new ListMyPurchasesUseCase({ reader, clock }),
      get: new GetMyPurchaseUseCase({ reader, clock }),
      confirm3ds: new ConfirmThreeDsUseCase({ uow, reader, gateway, clock, logger, kick }),
      publicConfig: () => gateway.publicConfig(),
    },
    enrollmentRoutes: {
      enrollFree: new EnrollFreeUseCase({ uow, courses, clock, kick }),
      list: new ListMyEnrollmentsUseCase({ reader, clock }),
      access: new GetMyAccessUseCase({ reader, clock }),
    },
    couponRoutes: {
      create: new CreateCouponUseCase(couponDeps),
      list: new ListCouponsUseCase({ reader }),
      deactivate: new DeactivateCouponUseCase({ uow, clock }),
    },
    complaintRoutes: {
      file: new FileComplaintUseCase({
        uow,
        clock,
        rateLimiter: new RedisRateLimiter(redis, config.complaintRateLimit),
        kick,
      }),
      list: new ListComplaintsUseCase({ reader: new PrismaComplaintReader(db) }),
    },
    metrics: new GetMetricsUseCase({ metrics: new PrismaMetricsReader(db), clock }),
    resolve,
    expire,
  };

  const keys = overrides.jwks ?? remoteJwks(config.authJwksUrl);
  const guard = createAuthGuard({
    keys,
    redis,
    skip: (req) => req.path === '/health' || req.path === '/webhooks/payment',
  });

  const jobs = [
    new PeriodicJob(
      'reconciliador',
      config.reconcileIntervalMs,
      () => resolve.reconcileBatch(60_000),
      logger,
    ),
    new PeriodicJob('vencimiento', config.expiryIntervalMs, () => expire.execute(), logger),
  ];

  return {
    config,
    logger,
    db,
    redis,
    gateway,
    relay,
    deps,
    auth: { guard },
    startBackground() {
      relay.start();
      for (const j of jobs) j.start();
    },
    async health() {
      await withTimeout(db.$queryRaw`SELECT 1`, HEALTH_TIMEOUT_MS);
      await withTimeout(redis.ping(), HEALTH_TIMEOUT_MS);
    },
    async close() {
      await Promise.all(jobs.map((j) => j.stop()));
      await relay.stop();
      await db.$disconnect();
      await Promise.race([redis.quit(), new Promise((r) => setTimeout(r, 1000))]).catch(
        () => undefined,
      );
      redis.disconnect();
    },
  };
}

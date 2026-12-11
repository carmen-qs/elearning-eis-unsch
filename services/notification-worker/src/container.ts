import { createLogger, createRedisClient, type Logger, type Redis } from '@eis/shared';
import type { CourseTitles, EmailSender, UserContacts } from './application/ports/index.js';
import { SendExpiryNoticesUseCase } from './application/use-cases/expiry-notices.js';
import { ProcessMessageUseCase } from './application/use-cases/process-message.js';
import { SendNotificationUseCase } from './application/use-cases/send-notification.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import type { Config } from './infrastructure/config.js';
import { HttpCourseTitles, HttpUserContacts } from './infrastructure/directory/http-directories.js';
import { PeriodicJob } from './infrastructure/jobs/periodic.js';
import { FakeEmailSender, SmtpEmailSender } from './infrastructure/mail/email-senders.js';
import { SesEmailSender } from './infrastructure/mail/ses-email-sender.js';
import {
  createPrismaClient,
  type NotificationPrismaClient,
} from './infrastructure/prisma/client.js';
import { PrismaExpirationStore, PrismaSentLog } from './infrastructure/prisma/stores.js';
import {
  RedisAttemptCounter,
  RedisDeadLetter,
  StreamConsumer,
} from './infrastructure/redis/stream-consumer.js';

export interface Container {
  config: Config;
  logger: Logger;
  db: NotificationPrismaClient;
  redis: Redis;
  consumer: StreamConsumer;
  deps: {
    process: ProcessMessageUseCase;
    expiry: SendExpiryNoticesUseCase;
    send: SendNotificationUseCase;
  };
  startBackground(): void;
  health(): Promise<void>;
  close(): Promise<void>;
}

export interface ContainerOverrides {
  sender?: EmailSender;
  contacts?: UserContacts;
  titles?: CourseTitles;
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
  const logger = createLogger('notification-worker', config.logLevel);
  const clock = new SystemClock();
  const db = createPrismaClient(config.databaseUrl);
  const redis = createRedisClient(config.redisUrl);

  const real = overrides.sender
    ? undefined
    : config.emailSender === 'smtp'
      ? new SmtpEmailSender(config.smtp)
      : config.emailSender === 'ses'
        ? new SesEmailSender(config.ses)
        : undefined;
  const sender: EmailSender = overrides.sender ?? real ?? new FakeEmailSender();
  const send = new SendNotificationUseCase({
    contacts:
      overrides.contacts ?? new HttpUserContacts(config.authBaseUrl, config.internalApiToken),
    titles: overrides.titles ?? new HttpCourseTitles(config.catalogBaseUrl),
    sender,
    sentLog: new PrismaSentLog(db),
    clock,
    logger,
    webUrl: config.webUrl,
  });
  const expirations = new PrismaExpirationStore(db);
  const processMessage = new ProcessMessageUseCase({
    send,
    expirations,
    attempts: new RedisAttemptCounter(redis),
    dead: new RedisDeadLetter(redis),
    clock,
    logger,
    maxAttempts: config.maxAttempts,
  });
  const expiry = new SendExpiryNoticesUseCase({
    expirations,
    send,
    clock,
    logger,
    noticeDays: config.expiryNoticeDays,
  });
  const consumer = new StreamConsumer({
    redis: redis.duplicate(),
    process: processMessage,
    logger,
    claimIdleMs: config.claimIdleMs,
  });
  const job = new PeriodicJob(
    'aviso-de-cierre',
    config.expiryNoticeIntervalMs,
    () => expiry.execute(),
    logger,
  );

  return {
    config,
    logger,
    db,
    redis,
    consumer,
    deps: { process: processMessage, expiry, send },
    startBackground() {
      consumer.start();
      job.start();
    },
    async health() {
      await withTimeout(db.$queryRaw`SELECT 1`, HEALTH_TIMEOUT_MS);
      await withTimeout(redis.ping(), HEALTH_TIMEOUT_MS);
    },
    async close() {
      await job.stop();
      await consumer.stop();
      real?.close();
      await db.$disconnect();
      await Promise.race([redis.quit(), new Promise((r) => setTimeout(r, 1000))]).catch(
        () => undefined,
      );
      redis.disconnect();
    },
  };
}

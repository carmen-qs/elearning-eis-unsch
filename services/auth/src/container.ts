import { createLogger, createRedisClient, type Logger, type Redis } from '@eis/shared';
import type { Deps } from './application/use-cases/deps.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import type { Config } from './infrastructure/config.js';
import { RedisStreamEmailSender } from './infrastructure/email/redis-stream-email-sender.js';
import {
  createPrismaClients,
  disconnectClients,
  type AuthPrismaClient,
  type Clients,
} from './infrastructure/prisma/client.js';
import { PrismaEmailTokenRepository } from './infrastructure/prisma/email-token-repository.js';
import { PrismaAuditLog } from './infrastructure/prisma/security-event-repository.js';
import { PrismaUserRepository } from './infrastructure/prisma/user-repository.js';
import { RedisResendLimiter } from './infrastructure/redis/resend-limiter.js';
import { Argon2PasswordHasher } from './infrastructure/security/argon2-password-hasher.js';
import { CryptoOpaqueTokens } from './infrastructure/security/token-hash.js';

/** Raíz de composición: único lugar donde se conectan puertos con adaptadores reales. */
export interface Container {
  config: Config;
  logger: Logger;
  db: Clients<AuthPrismaClient>;
  redis: Redis;
  deps: Deps;
  close(): Promise<void>;
}

export function buildContainer(config: Config): Container {
  const logger = createLogger('auth', config.logLevel);
  const db = createPrismaClients({
    primaryUrl: config.databaseUrl,
    replicaUrl: config.databaseReplicaUrl,
  });
  const redis = createRedisClient(config.redisUrl);
  const deps: Deps = {
    users: new PrismaUserRepository(db),
    emailTokens: new PrismaEmailTokenRepository(db),
    hasher: new Argon2PasswordHasher(config.argon2),
    opaque: new CryptoOpaqueTokens(),
    emailSender: new RedisStreamEmailSender(redis),
    audit: new PrismaAuditLog(db),
    clock: new SystemClock(),
    logger,
    resendLimiter: new RedisResendLimiter(redis),
    webBaseUrl: config.webBaseUrl,
  };
  return {
    config,
    logger,
    db,
    redis,
    deps,
    async close() {
      await disconnectClients(db);
      await redis.quit();
    },
  };
}

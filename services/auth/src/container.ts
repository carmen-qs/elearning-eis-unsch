import { randomUUID } from 'node:crypto';
import { createLocalJWKSet } from 'jose';
import {
  createAuthGuard,
  createLogger,
  createRedisClient,
  type Logger,
  type Redis,
} from '@eis/shared';
import type { RequestHandler } from 'express';
import type { Deps } from './application/use-cases/deps.js';
import { REGISTER_LIMIT_PER_IP, REGISTER_WINDOW_SECONDS } from './domain/login-throttle.js';
import { MAX_ACTIVE_SESSIONS } from './domain/session.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import { ConfigError, type Config } from './infrastructure/config.js';
import { RedisStreamEmailSender } from './infrastructure/email/redis-stream-email-sender.js';
import { GeoipLiteLocator } from './infrastructure/geoip/geoip-lite-locator.js';
import {
  createPrismaClients,
  disconnectClients,
  type AuthPrismaClient,
  type Clients,
} from './infrastructure/prisma/client.js';
import { PrismaEmailTokenRepository } from './infrastructure/prisma/email-token-repository.js';
import { PrismaMetricsReader } from './infrastructure/prisma/metrics-reader.js';
import { PrismaRoleChangeRepository } from './infrastructure/prisma/role-change-repository.js';
import {
  PrismaAuditLog,
  PrismaSecurityEventRepository,
} from './infrastructure/prisma/security-event-repository.js';
import { PrismaSessionHistoryRepository } from './infrastructure/prisma/session-history-repository.js';
import { PrismaUserRepository } from './infrastructure/prisma/user-repository.js';
import { PrismaTeacherInvitationRepository } from './infrastructure/prisma/teacher-invitation-repository.js';
import { PrismaTeacherApplicationRepository } from './infrastructure/prisma/teacher-application-repository.js';
import { HttpCatalogTeacherCourses } from './infrastructure/catalog/http-catalog-teacher-courses.js';
import { RedisLoginThrottle } from './infrastructure/redis/login-throttle.js';
import { RedisResendLimiter } from './infrastructure/redis/resend-limiter.js';
import { RedisSessionStore } from './infrastructure/redis/session-store.js';
import { Argon2PasswordHasher } from './infrastructure/security/argon2-password-hasher.js';
import { JoseTokenService } from './infrastructure/security/jose-token-service.js';
import { CryptoOpaqueTokens } from './infrastructure/security/token-hash.js';

/** Raíz de composición: único lugar donde se conectan puertos con adaptadores reales. */
export interface Container {
  config: Config;
  logger: Logger;
  db: Clients<AuthPrismaClient>;
  redis: Redis;
  deps: Deps;
  auth: { guard: RequestHandler };
  close(): Promise<void>;
}

export async function buildContainer(config: Config): Promise<Container> {
  if (!config.jwt) {
    throw new ConfigError('Configuración inválida en: JWT_PRIVATE_KEY, JWT_PUBLIC_KEY, JWT_KEY_ID');
  }
  const logger = createLogger('auth', config.logLevel);
  const db = createPrismaClients({
    primaryUrl: config.databaseUrl,
    replicaUrl: config.databaseReplicaUrl,
  });
  const redis = createRedisClient(config.redisUrl);
  const tokens = await JoseTokenService.create(config.jwt);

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
    registerLimiter: new RedisResendLimiter(redis, REGISTER_LIMIT_PER_IP, REGISTER_WINDOW_SECONDS),
    throttle: new RedisLoginThrottle(redis),
    webBaseUrl: config.webBaseUrl,
    sessions: new RedisSessionStore(redis),
    sessionHistory: new PrismaSessionHistoryRepository(db),
    tokens,
    geo: new GeoipLiteLocator(),
    roleChanges: new PrismaRoleChangeRepository(db),
    securityEvents: new PrismaSecurityEventRepository(db),
    metrics: new PrismaMetricsReader(db),
    suspiciousWindowMs: config.suspiciousWindowMinutes * 60_000,
    maxActiveSessions: MAX_ACTIVE_SESSIONS,
    newId: randomUUID,
    teacherInvitations: new PrismaTeacherInvitationRepository(db),
    teacherApplications: new PrismaTeacherApplicationRepository(db),
    // Spec 017: 10 intentos cada 15 min por IP en los enlaces de invitación.
    invitationLimiter: new RedisResendLimiter(redis, 10, 900),
    catalogCourses: new HttpCatalogTeacherCourses(
      config.catalogBaseUrl,
      config.internalApiToken ?? '',
    ),
  };

  // ADR-013: el propio servicio auth valida sus tokens con el mismo guard que usarán los demás.
  const guard = createAuthGuard({ keys: createLocalJWKSet((await tokens.jwks()) as never), redis });

  return {
    config,
    logger,
    db,
    redis,
    deps,
    auth: { guard },
    async close() {
      await disconnectClients(db);
      await Promise.race([redis.quit(), new Promise((r) => setTimeout(r, 1000))]).catch(
        () => undefined,
      );
      redis.disconnect();
    },
  };
}

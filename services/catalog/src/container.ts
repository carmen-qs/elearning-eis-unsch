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
import type { CdnPurger } from './application/ports/cdn-purger.js';
import type { CacheInvalidator } from './application/ports/cache-invalidator.js';
import type { EventPublisher } from './application/ports/event-publisher.js';
import type { OutboxStore } from './application/ports/outbox.js';
import { LogCdnPurger, NoopCdnPurger } from './infrastructure/cdn/purgers.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import type { Config } from './infrastructure/config.js';
import { OutboxRelay } from './infrastructure/outbox/outbox-relay.js';
import { PrismaOutbox } from './infrastructure/outbox/prisma-outbox.js';
import {
  createPrismaClients,
  disconnectClients,
  type CatalogPrismaClient,
  type Clients,
} from './infrastructure/prisma/client.js';
import { ReadExecutor } from './infrastructure/prisma/read-executor.js';
import { RedisCacheInvalidator } from './infrastructure/redis/cache-invalidator.js';
import { RedisStreamEventPublisher } from './infrastructure/redis/event-publisher.js';

/** Raíz de composición: único lugar donde se conectan puertos con adaptadores reales. */
export interface Container {
  config: Config;
  logger: Logger;
  db: Clients<CatalogPrismaClient>;
  /** Lecturas públicas: réplica con respaldo al primario. */
  reads: ReadExecutor<CatalogPrismaClient>;
  redis: Redis;
  outbox: OutboxStore;
  invalidator: CacheInvalidator;
  events: EventPublisher;
  purger: CdnPurger;
  relay: OutboxRelay;
  auth: { guard: RequestHandler };
  /** Comprueba PostgreSQL y Redis (GET /health). Rechaza si alguno no responde a tiempo. */
  health(): Promise<void>;
  close(): Promise<void>;
}

export interface ContainerOverrides {
  /** Pruebas: claves públicas locales en lugar del JWKS remoto de `auth`. */
  jwks?: JWTVerifyGetKey;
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
  const logger = createLogger('catalog', config.logLevel);
  const clock = new SystemClock();
  const db = createPrismaClients({
    primaryUrl: config.databaseUrl,
    replicaUrl: config.databaseReplicaUrl,
  });
  const reads = new ReadExecutor(db, { logger });
  const redis = createRedisClient(config.redisUrl);

  const outbox = new PrismaOutbox(db);
  const invalidator = new RedisCacheInvalidator(redis);
  const events = new RedisStreamEventPublisher(redis);
  const purger: CdnPurger =
    config.cdn.purger === 'noop' ? new NoopCdnPurger() : new LogCdnPurger(logger);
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

  // Rutas autenticadas: JWKS de `auth` (caché local de 10 min) y sesión viva en Redis (ADR-013).
  const keys = overrides.jwks ?? remoteJwks(config.authJwksUrl);
  const guard = createAuthGuard({ keys, redis });

  return {
    config,
    logger,
    db,
    reads,
    redis,
    outbox,
    invalidator,
    events,
    purger,
    relay,
    auth: { guard },
    async health() {
      await withTimeout(db.write.$queryRaw`SELECT 1`, HEALTH_TIMEOUT_MS);
      await withTimeout(redis.ping(), HEALTH_TIMEOUT_MS);
    },
    async close() {
      await relay.stop();
      await disconnectClients(db);
      await Promise.race([redis.quit(), new Promise((r) => setTimeout(r, 1000))]).catch(
        () => undefined,
      );
      redis.disconnect();
    },
  };
}

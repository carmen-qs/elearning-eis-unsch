import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';
import type { Express } from 'express';
import type { Redis } from '@eis/shared';
import { buildContainer, type Container } from '../../../src/container.js';
import { loadConfig, type Config } from '../../../src/infrastructure/config.js';
import type { AuthPrismaClient, Clients } from '../../../src/infrastructure/prisma/client.js';
import { createApp } from '../../../src/http/app.js';

export interface Harness {
  app: Express;
  config: Config;
  container: Container;
  db: Clients<AuthPrismaClient>;
  redis: Redis;
  redisUrl: string;
  /** Vacía Redis y las tablas del esquema auth entre pruebas. */
  reset(): Promise<void>;
  /** Detiene solo Redis (para probar la falla cerrada de ADR-013). */
  stopRedis(): Promise<void>;
  stop(): Promise<void>;
}

/** Arnés de integración: PostgreSQL y Redis reales (Testcontainers) con migraciones aplicadas. */
export async function startHarness(extraEnv: Record<string, string> = {}): Promise<Harness> {
  const pg = await new PostgreSqlContainer('pgvector/pgvector:pg16').start();
  const redisContainer = await new RedisContainer('redis:7-alpine').start();
  const databaseUrl = pg.getConnectionUri();
  const redisUrl = redisContainer.getConnectionUrl();

  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: new URL('../../../', import.meta.url).pathname,
    env: { ...process.env, DIRECT_URL: databaseUrl, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });

  const keys = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const config = loadConfig({
    JWT_PRIVATE_KEY: keys.privateKey.replace(/\n/g, '\\n'),
    JWT_PUBLIC_KEY: keys.publicKey.replace(/\n/g, '\\n'),
    JWT_KEY_ID: 'test-key',
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    COOKIE_SECURE: 'true',
    LOG_LEVEL: 'silent',
    ...extraEnv,
  });
  const container = await buildContainer(config);
  const { db, redis } = container;

  return {
    app: createApp(container),
    config,
    container,
    db,
    redis,
    redisUrl,
    async reset() {
      await redis.flushdb();
      await db.write.$executeRawUnsafe(
        'TRUNCATE auth.security_events, auth.role_changes, auth.sessions, auth.email_tokens, auth.users CASCADE',
      );
    },
    async stopRedis() {
      await redisContainer.stop();
    },
    async stop() {
      await container.close();
      await pg.stop();
      await redisContainer.stop().catch(() => undefined);
    },
  };
}

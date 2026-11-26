import { execFileSync } from 'node:child_process';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import type { Express } from 'express';
import { createLogger } from '@eis/shared';
import { loadConfig, type Config } from '../../../src/infrastructure/config.js';
import {
  createPrismaClients,
  disconnectClients,
  type Clients,
  type AuthPrismaClient,
} from '../../../src/infrastructure/prisma/client.js';
import { createApp } from '../../../src/http/app.js';

export interface Harness {
  app: Express;
  config: Config;
  db: Clients<AuthPrismaClient>;
  redisUrl: string;
  /** Vacía las tablas del esquema auth entre pruebas. */
  reset(): Promise<void>;
  stop(): Promise<void>;
}

/** Arnés de integración: PostgreSQL y Redis reales (Testcontainers) con migraciones aplicadas. */
export async function startHarness(extraEnv: Record<string, string> = {}): Promise<Harness> {
  const pg: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    'pgvector/pgvector:pg16',
  ).start();
  const redis: StartedRedisContainer = await new RedisContainer('redis:7-alpine').start();
  const databaseUrl = pg.getConnectionUri();
  const redisUrl = redis.getConnectionUrl();

  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: new URL('../../../', import.meta.url).pathname,
    env: { ...process.env, DIRECT_URL: databaseUrl, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });

  const config = loadConfig({
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    COOKIE_SECURE: 'false',
    ...extraEnv,
  });
  const db = createPrismaClients({ primaryUrl: config.databaseUrl });
  const app = createApp({ logger: createLogger('auth-test', 'silent') });

  return {
    app,
    config,
    db,
    redisUrl,
    async reset() {
      await db.write.$executeRawUnsafe(
        'TRUNCATE auth.security_events, auth.role_changes, auth.sessions, auth.email_tokens, auth.users CASCADE',
      );
    },
    async stop() {
      await disconnectClients(db);
      await pg.stop();
      await redis.stop();
    },
  };
}

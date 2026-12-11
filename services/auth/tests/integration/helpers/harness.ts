import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import pg from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import {
  GenericContainer,
  Network,
  Wait,
  type StartedNetwork,
  type StartedTestContainer,
} from 'testcontainers';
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

/**
 * El contenedor de Postgres puede publicar el puerto antes de aceptar conexiones (el log de
 * "listo" aparece en el arranque temporal de initdb). Se espera a una consulta real, con
 * reintentos, en vez de fallar con P1001 al migrar.
 */
/** Espera máxima a Postgres: `TEST_PG_WAIT_MS` (90 s por defecto; el arranque se alarga con muchos contenedores a la vez). */
const PG_WAIT_MS = Number(process.env['TEST_PG_WAIT_MS'] ?? 90_000);

export async function waitForPostgres(url: string, timeoutMs = PG_WAIT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2_000 });
    try {
      await client.connect();
      await client.query('SELECT 1');
      return;
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 500));
    } finally {
      await client.end().catch(() => undefined);
    }
  }
  throw new Error(
    `Postgres no aceptó conexiones en ${timeoutMs} ms: ${lastError instanceof Error ? lastError.message : 'error'}`,
  );
}

const PGBOUNCER_PORT = 6432;

/** PgBouncer en modo transacción con la misma configuración que `infra/docker-compose.yml`. */
async function startPgBouncer(
  network: StartedNetwork,
  pg: StartedPostgreSqlContainer,
): Promise<StartedTestContainer> {
  return new GenericContainer('edoburu/pgbouncer:latest')
    .withNetwork(network)
    .withEnvironment({
      DB_HOST: 'postgres',
      DB_PORT: '5432',
      DB_USER: pg.getUsername(),
      DB_PASSWORD: pg.getPassword(),
      DB_NAME: pg.getDatabase(),
      LISTEN_PORT: String(PGBOUNCER_PORT),
      POOL_MODE: 'transaction',
      AUTH_TYPE: 'scram-sha-256',
      MAX_CLIENT_CONN: '1000',
      // Pool pequeño a propósito: obliga a multiplexar muchas conexiones de cliente.
      DEFAULT_POOL_SIZE: '5',
    })
    .withExposedPorts(PGBOUNCER_PORT)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
}

function poolUrl(pg: StartedPostgreSqlContainer, bouncer: StartedTestContainer): string {
  const u = new URL(pg.getConnectionUri());
  u.hostname = bouncer.getHost();
  u.port = String(bouncer.getMappedPort(PGBOUNCER_PORT));
  return u.toString();
}

/** Arnés de integración: PostgreSQL y Redis reales (Testcontainers) con migraciones aplicadas. */
export interface HarnessOptions {
  /** Levanta una segunda base de datos vacía y la usa como réplica de lectura (desfasada a propósito). */
  replica?: boolean;
  /**
   * La aplicación se conecta por PgBouncer en modo transacción (como en `infra/docker-compose.yml`)
   * y las migraciones por conexión directa (T092). También se activa con `TEST_PGBOUNCER=1`.
   */
  pgbouncer?: boolean;
}

export async function startHarness(
  extraEnv: Record<string, string> = {},
  opts: HarnessOptions = {},
): Promise<Harness> {
  const viaPgBouncer = opts.pgbouncer ?? process.env['TEST_PGBOUNCER'] === '1';
  const network = viaPgBouncer ? await new Network().start() : undefined;
  const pgContainer = new PostgreSqlContainer('pgvector/pgvector:pg16');
  const pg = await (
    network ? pgContainer.withNetwork(network).withNetworkAliases('postgres') : pgContainer
  ).start();
  const bouncer = network ? await startPgBouncer(network, pg) : undefined;
  const redisContainer = await new RedisContainer('redis:7-alpine').start();
  // Con PgBouncer: `DATABASE_URL` (aplicación) por el pool, `directUrl` (migraciones) directa.
  const directUrl = pg.getConnectionUri();
  const databaseUrl = bouncer ? poolUrl(pg, bouncer) : directUrl;
  const redisUrl = redisContainer.getConnectionUrl();

  const migrate = async (url: string) => {
    await waitForPostgres(url);
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: new URL('../../../', import.meta.url).pathname,
      env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url },
      stdio: 'pipe',
    });
  };
  await migrate(directUrl);

  // Réplica "desfasada": misma estructura pero sin datos, para detectar lecturas que la usen.
  const replicaPg = opts.replica
    ? await new PostgreSqlContainer('pgvector/pgvector:pg16').start()
    : undefined;
  if (replicaPg) await migrate(replicaPg.getConnectionUri());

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
    DIRECT_URL: directUrl,
    REDIS_URL: redisUrl,
    ...(replicaPg ? { DATABASE_REPLICA_URL: replicaPg.getConnectionUri() } : {}),
    COOKIE_SECURE: 'true',
    LOG_LEVEL: 'error',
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
        'TRUNCATE auth.security_events, auth.role_changes, auth.sessions, auth.email_tokens, auth.teacher_invitations, auth.teacher_applications, auth.users CASCADE',
      );
    },
    async stopRedis() {
      await redisContainer.stop();
    },
    async stop() {
      await container.close();
      await bouncer?.stop();
      await pg.stop();
      await network?.stop().catch(() => undefined);
      await replicaPg?.stop();
      await redisContainer.stop().catch(() => undefined);
    },
  };
}

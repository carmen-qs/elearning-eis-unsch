import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { SignJWT, createLocalJWKSet, exportJWK, importSPKI } from 'jose';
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
import { sessionKey, sessionsKey, type AuthRole, type Redis } from '@eis/shared';
import { buildContainer, type Container, type ContainerOverrides } from '../../../src/container.js';
import { FakeEmbeddingProvider } from '../../../src/infrastructure/ai/fake-embeddings.js';
import { FakeLlmProvider } from '../../../src/infrastructure/ai/fake-llm.js';
import { FakeCaptionsClient } from '../../../src/infrastructure/captions/captions.js';
import { CircuitBreaker } from '../../../src/application/circuit-breaker.js';
import { loadConfig, type Config } from '../../../src/infrastructure/config.js';
import type { AiPrismaClient } from '../../../src/infrastructure/prisma/client.js';
import { createApp } from '../../../src/http/app.js';

export interface TestUser {
  sub: string;
  sid: string;
  role: AuthRole;
  name: string;
  /** `Authorization: Bearer <token>` listo para usar en Supertest. */
  token: string;
}

export interface SessionOptions {
  sub?: string;
  role?: AuthRole;
  name?: string | null;
  /** Correo verificado (por defecto sí). */
  ev?: boolean;
}

export interface Harness {
  app: Express;
  config: Config;
  container: Container;
  clock: { offsetMs: number; now(): Date };
  llm: FakeLlmProvider;
  captions: FakeCaptionsClient;
  videos: Map<string, { lessonId: string; courseId: string }>;
  owners: Map<string, string>;
  db: AiPrismaClient;
  redis: Redis;
  redisUrl: string;
  /** Crea una sesión viva en Redis y firma un JWT como lo haría `auth` (iss, aud y claims). */
  session(opts?: SessionOptions): Promise<TestUser>;
  teacher(name?: string): Promise<TestUser>;
  student(name?: string): Promise<TestUser>;
  director(name?: string): Promise<TestUser>;
  /** Vacía Redis y las tablas del esquema ai entre pruebas. */
  reset(): Promise<void>;
  /** Detiene solo Redis (para probar la falla abierta de la lectura pública y /health). */
  stopRedis(): Promise<void>;
  /** Detiene solo PostgreSQL (para probar /health). */
  stopDatabase(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * El contenedor de Postgres puede publicar el puerto antes de aceptar conexiones. Se espera a una
 * consulta real, con reintentos, en vez de fallar con P1001 al migrar.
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

export const WEBHOOK_SECRET = 'secreto-webhook-de-prueba';

const PGBOUNCER_PORT = 6432;

/** PgBouncer en modo transacción con la misma configuración que `infra/docker-compose.yml`. */
async function startPgBouncer(
  network: StartedNetwork,
  pgc: StartedPostgreSqlContainer,
): Promise<StartedTestContainer> {
  return new GenericContainer('edoburu/pgbouncer:latest')
    .withNetwork(network)
    .withEnvironment({
      DB_HOST: 'postgres',
      DB_PORT: '5432',
      DB_USER: pgc.getUsername(),
      DB_PASSWORD: pgc.getPassword(),
      DB_NAME: pgc.getDatabase(),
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

function poolUrl(pgc: StartedPostgreSqlContainer, bouncer: StartedTestContainer): string {
  const u = new URL(pgc.getConnectionUri());
  u.hostname = bouncer.getHost();
  u.port = String(bouncer.getMappedPort(PGBOUNCER_PORT));
  return u.toString();
}

export interface HarnessOptions {
  /** La aplicación se conecta por PgBouncer en modo transacción. También con `TEST_PGBOUNCER=1`. */
  pgbouncer?: boolean;
  /** Spec 015: dobles extra (transcriptor, extractor, almacén de VTT…). */
  overrides?: Partial<ContainerOverrides>;
}

/** Arnés de integración: PostgreSQL y Redis reales (Testcontainers) con migraciones aplicadas. */
export async function startHarness(
  extraEnv: Record<string, string> = {},
  opts: HarnessOptions = {},
): Promise<Harness> {
  const viaPgBouncer = opts.pgbouncer ?? process.env['TEST_PGBOUNCER'] === '1';
  const network = viaPgBouncer ? await new Network().start() : undefined;
  const pgContainer = new PostgreSqlContainer('pgvector/pgvector:pg16');
  const pgc = await (
    network ? pgContainer.withNetwork(network).withNetworkAliases('postgres') : pgContainer
  ).start();
  const bouncer = network ? await startPgBouncer(network, pgc) : undefined;
  const redisContainer = await new RedisContainer('redis:7-alpine').start();
  // Con PgBouncer: `DATABASE_URL` (aplicación) por el pool, `DIRECT_URL` (migraciones) directa.
  const directUrl = pgc.getConnectionUri();
  const databaseUrl = bouncer ? poolUrl(pgc, bouncer) : directUrl;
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

  // Par RS256 de prueba: el JWKS es local, así que no hace falta levantar `auth`.
  const keys = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const publicJwk = {
    ...(await exportJWK(await importSPKI(keys.publicKey, 'RS256', { extractable: true }))),
    kid: 'test-key',
    alg: 'RS256',
    use: 'sig',
  };
  const { importPKCS8 } = await import('jose');
  const privateKey = await importPKCS8(keys.privateKey, 'RS256');

  const config = loadConfig({
    DATABASE_URL: databaseUrl,
    DIRECT_URL: directUrl,
    REDIS_URL: redisUrl,
    AUTH_JWKS_URL: 'http://auth.invalid/.well-known/jwks.json',
    CATALOG_BASE_URL: 'http://catalog.invalid',
    INTERNAL_API_TOKEN: 'token-interno-de-prueba',
    CLOUDFLARE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    MIN_SIMILARITY: '0.2',
    LLM_TIMEOUT_MS: '600',
    LOG_LEVEL: 'error',
    ...extraEnv,
  });
  const llm = new FakeLlmProvider();
  const captions = new FakeCaptionsClient();
  const videos = new Map<string, { lessonId: string; courseId: string }>();
  const owners = new Map<string, string>();
  // Reloj del servicio con desfase controlable: las pruebas de vencimiento lo adelantan en vez de esperar.
  const clock = { offsetMs: 0, now: () => new Date(Date.now() + clock.offsetMs) };
  const container = buildContainer(config, {
    clock,
    jwks: createLocalJWKSet({ keys: [publicJwk] }),
    llm,
    // Con subtítulos propios (spec 015) la ingesta lee el VTT del almacenamiento real.
    ...(extraEnv['CAPTIONS_PROVIDER'] === 'storage' ? {} : { captions }),
    embeddings: new FakeEmbeddingProvider(),
    lessons: { byVideo: async (uid: string) => videos.get(uid) ?? null },
    owners: { teacherOf: async (courseId: string) => owners.get(courseId) ?? null },
    captionOwners: { teacherOf: async (courseId: string) => owners.get(courseId) ?? null },
    breaker: new CircuitBreaker(5, 30_000),
    ...opts.overrides,
  });
  const { db, redis } = container;

  async function session(o: SessionOptions = {}): Promise<TestUser> {
    const sub = o.sub ?? randomUUID();
    const sid = randomUUID();
    const role = o.role ?? 'student';
    const name = o.name === undefined ? 'Usuario de prueba' : o.name;
    await redis.set(sessionKey(sub, sid), '1', 'EX', 900);
    await redis.zadd(sessionsKey(sub), Date.now(), sid);
    const claims: Record<string, unknown> = { sid, role, ev: o.ev ?? true };
    if (name !== null) claims['name'] = name;
    const iat = Math.floor(Date.now() / 1000);
    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setSubject(sub)
      .setIssuer('eis-unsch-auth')
      .setAudience('eis-unsch')
      .setIssuedAt(iat)
      .setExpirationTime(iat + 900)
      .sign(privateKey);
    return { sub, sid, role, name: name ?? '', token };
  }

  return {
    app: createApp(container),
    clock,
    config,
    container,
    llm,
    captions,
    videos,
    owners,
    db,
    redis,
    redisUrl,
    session,
    teacher: (name = 'Docente de prueba') => session({ role: 'teacher', name }),
    student: (name = 'Estudiante de prueba') => session({ role: 'student', name }),
    director: (name = 'Dirección de prueba') => session({ role: 'director', name }),
    async reset() {
      await redis.flushdb();
      await db.$executeRawUnsafe(
        'TRUNCATE ai.chat_messages, ai.transcript_chunks, ai.lesson_transcripts, ai.enrollments, ai.lesson_captions, ai.staged_captions RESTART IDENTITY CASCADE',
      );
    },
    async stopRedis() {
      await redisContainer.stop();
    },
    async stopDatabase() {
      await pgc.stop();
    },
    async stop() {
      await container.close().catch(() => undefined);
      await bouncer?.stop().catch(() => undefined);
      await pgc.stop().catch(() => undefined);
      await network?.stop().catch(() => undefined);
      await redisContainer.stop().catch(() => undefined);
    },
  };
}

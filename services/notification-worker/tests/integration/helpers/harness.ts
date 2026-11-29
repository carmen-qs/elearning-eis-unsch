import { execFileSync } from 'node:child_process';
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
import type {
  CourseTitles,
  EmailSender,
  OutgoingEmail,
  UserContacts,
} from '../../../src/application/ports/index.js';
import { DirectoryUnavailableError } from '../../../src/application/ports/index.js';
import { loadConfig, type Config } from '../../../src/infrastructure/config.js';
import type { NotificationPrismaClient } from '../../../src/infrastructure/prisma/client.js';
import { createApp } from '../../../src/http/app.js';

export interface MailpitMessage {
  id: string;
  subject: string;
  to: string[];
  text: string;
  html: string;
}

/** Cuentas simuladas (API interna de auth). */
export class StubContacts implements UserContacts {
  map = new Map<string, { name: string; email: string }>();
  down = false;
  async get(userId: string) {
    if (this.down) throw new DirectoryUnavailableError('auth');
    return this.map.get(userId) ?? null;
  }
}
/** Títulos de curso simulados. */
export class StubTitles implements CourseTitles {
  map = new Map<string, string>();
  async get(slug: string) {
    return this.map.get(slug) ?? null;
  }
}
/** Envuelve el SMTP real para poder provocar fallos y contar envíos. */
export class FlakySender implements EmailSender {
  failures = 0;
  attempts = 0;
  constructor(private readonly inner: EmailSender) {}
  async send(e: OutgoingEmail) {
    this.attempts++;
    if (this.failures > 0) {
      this.failures--;
      throw new Error('SMTP caído (simulado)');
    }
    await this.inner.send(e);
  }
}

export interface Harness {
  app: Express;
  config: Config;
  container: Container;
  db: NotificationPrismaClient;
  redis: Redis;
  contacts: StubContacts;
  titles: StubTitles;
  sender: FlakySender;
  mailpit: { messages(): Promise<MailpitMessage[]>; clear(): Promise<void> };
  reset(): Promise<void>;
  stop(): Promise<void>;
}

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

/** Arnés de integración: PostgreSQL, Redis y Mailpit (SMTP real de pruebas) con migraciones aplicadas. */
export async function startHarness(extraEnv: Record<string, string> = {}): Promise<Harness> {
  const viaPgBouncer = process.env['TEST_PGBOUNCER'] === '1';
  const network = viaPgBouncer ? await new Network().start() : undefined;
  const pgContainer = new PostgreSqlContainer('postgres:16-alpine');
  const pgc = await (
    network ? pgContainer.withNetwork(network).withNetworkAliases('postgres') : pgContainer
  ).start();
  const bouncer = network ? await startPgBouncer(network, pgc) : undefined;
  const redisContainer = await new RedisContainer('redis:7-alpine').start();
  const mailpitContainer = await new GenericContainer('axllent/mailpit:latest')
    .withExposedPorts(1025, 8025)
    .withWaitStrategy(Wait.forHttp('/api/v1/info', 8025))
    .start();
  const mailApi = `http://${mailpitContainer.getHost()}:${mailpitContainer.getMappedPort(8025)}`;
  const mailpit = {
    async messages(): Promise<MailpitMessage[]> {
      const list = (await (await fetch(`${mailApi}/api/v1/messages`)).json()) as {
        messages: Array<{ ID: string }>;
      };
      return Promise.all(
        list.messages.map(async (m) => {
          const f = (await (await fetch(`${mailApi}/api/v1/message/${m.ID}`)).json()) as {
            ID: string;
            Subject: string;
            To: Array<{ Address: string }>;
            Text: string;
            HTML: string;
          };
          return {
            id: f.ID,
            subject: f.Subject,
            to: f.To.map((t) => t.Address),
            text: f.Text,
            html: f.HTML,
          };
        }),
      );
    },
    async clear() {
      await fetch(`${mailApi}/api/v1/messages`, { method: 'DELETE' });
    },
  };

  const directUrl = pgc.getConnectionUri();
  const databaseUrl = bouncer ? poolUrl(pgc, bouncer) : directUrl;
  await waitForPostgres(directUrl);
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: new URL('../../../', import.meta.url).pathname,
    env: { ...process.env, DIRECT_URL: directUrl, DATABASE_URL: directUrl },
    stdio: 'pipe',
  });

  const config = loadConfig({
    DATABASE_URL: databaseUrl,
    DIRECT_URL: directUrl,
    REDIS_URL: redisContainer.getConnectionUrl(),
    AUTH_BASE_URL: 'http://auth.invalid',
    CATALOG_BASE_URL: 'http://catalog.invalid',
    INTERNAL_API_TOKEN: 'token-interno-de-prueba',
    SMTP_HOST: mailpitContainer.getHost(),
    SMTP_PORT: String(mailpitContainer.getMappedPort(1025)),
    PUBLIC_WEB_URL: 'https://eis.test',
    CLAIM_IDLE_MS: '1',
    MAX_ATTEMPTS: '3',
    LOG_LEVEL: 'error',
    ...extraEnv,
  });
  const contacts = new StubContacts();
  const titles = new StubTitles();
  // El SMTP real (Mailpit) detrás de un envoltorio que permite provocar fallos.
  const { SmtpEmailSender } = await import('../../../src/infrastructure/mail/email-senders.js');
  const smtp = new SmtpEmailSender(config.smtp);
  const sender = new FlakySender(smtp);
  const container = buildContainer(config, { contacts, titles, sender });
  const { db, redis } = container;

  return {
    app: createApp(container),
    config,
    container,
    db,
    redis,
    contacts,
    titles,
    sender,
    mailpit,
    async reset() {
      await redis.flushdb();
      await mailpit.clear();
      contacts.map.clear();
      contacts.down = false;
      titles.map.clear();
      sender.failures = 0;
      sender.attempts = 0;
      await db.$executeRawUnsafe(
        'TRUNCATE notification.sent, notification.expirations RESTART IDENTITY CASCADE',
      );
    },
    async stop() {
      await container.close().catch(() => undefined);
      smtp.close();
      await bouncer?.stop().catch(() => undefined);
      await pgc.stop().catch(() => undefined);
      await network?.stop().catch(() => undefined);
      await redisContainer.stop().catch(() => undefined);
      await mailpitContainer.stop().catch(() => undefined);
    },
  };
}

import { z } from 'zod';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const int = (def: number) =>
  z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(def));

const schema = z
  .object({
    PORT: int(3001),
    LOG_LEVEL: z.string().default('info'),
    DATABASE_URL: z.string().min(1),
    DIRECT_URL: optionalString,
    DATABASE_REPLICA_URL: optionalString,
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
    JWT_PRIVATE_KEY: optionalString,
    JWT_PUBLIC_KEY: optionalString,
    JWT_KEY_ID: optionalString,
    JWT_PREVIOUS_PUBLIC_KEY: optionalString,
    JWT_PREVIOUS_KEY_ID: optionalString,
    NODE_ENV: optionalString,
    PUBLIC_WEB_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
    TRUSTED_PROXY_HOPS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(0).max(5).default(1),
    ),
    COOKIE_SECURE: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).default('true')),
    INTERNAL_API_TOKEN: optionalString,
    CATALOG_BASE_URL: z.preprocess(
      emptyToUndefined,
      z.string().url().default('http://localhost:3002'),
    ),
    SUSPICIOUS_WINDOW_MINUTES: int(60),
    SEED_DIRECTOR_NAME: optionalString,
    SEED_DIRECTOR_EMAIL: optionalString,
    SEED_DIRECTOR_PASSWORD: optionalString,
    ARGON2_MEMORY_KIB: int(19456),
    ARGON2_TIME_COST: int(2),
    ARGON2_PARALLELISM: int(1),
    ARGON2_MAX_CONCURRENCY: int(4),
    ARGON2_MAX_QUEUE: int(200),
  })
  .superRefine((e, ctx) => {
    const need = (key: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message: 'Variable obligatoria' });
    // Hallazgo 11: en producción los enlaces de los correos no pueden apuntar a localhost.
    if (e.NODE_ENV === 'production' && !e.PUBLIC_WEB_URL) need('PUBLIC_WEB_URL');
    // Hallazgo 14: la clave anterior y su kid van juntas.
    if (e.JWT_PREVIOUS_PUBLIC_KEY && !e.JWT_PREVIOUS_KEY_ID) need('JWT_PREVIOUS_KEY_ID');
    if (e.JWT_PREVIOUS_KEY_ID && !e.JWT_PREVIOUS_PUBLIC_KEY) need('JWT_PREVIOUS_PUBLIC_KEY');
  });

export interface Config {
  port: number;
  logLevel: string;
  databaseUrl: string;
  directUrl: string | undefined;
  databaseReplicaUrl: string | undefined;
  redisUrl: string;
  /** Token servicio a servicio de `/internal/*`; sin él esas rutas responden 404. */
  internalApiToken: string | undefined;
  /** Spec 017: API interna del catálogo (cursos activos de un docente). */
  catalogBaseUrl: string;
  jwt:
    | {
        privateKey: string;
        publicKey: string;
        keyId: string;
        /** Clave pública anterior, publicada en el JWKS mientras dure la rotación (research R-02). */
        previous?: { publicKey: string; keyId: string };
      }
    | undefined;
  /** Saltos de proxy de confianza para X-Forwarded-For (0 = no confiar en la cabecera). */
  trustedProxyHops: number;
  webBaseUrl: string;
  cookieSecure: boolean;
  /** Ventana (minutos) del acceso sospechoso: países distintos dentro de este lapso (US6). */
  suspiciousWindowMinutes: number;
  seedDirector: { name: string; email: string; password: string } | undefined;
  argon2: {
    memoryKib: number;
    timeCost: number;
    parallelism: number;
    maxConcurrency: number;
    maxQueue: number;
  };
}

const unescapePem = (v: string) => v.replace(/\\n/g, '\n');

/** Valida las variables de entorno. Los mensajes de error nunca incluyen valores. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))];
    throw new ConfigError(`Configuración inválida en: ${keys.join(', ')}`);
  }
  const e = parsed.data;
  const jwt =
    e.JWT_PRIVATE_KEY && e.JWT_PUBLIC_KEY && e.JWT_KEY_ID
      ? {
          privateKey: unescapePem(e.JWT_PRIVATE_KEY),
          publicKey: unescapePem(e.JWT_PUBLIC_KEY),
          keyId: e.JWT_KEY_ID,
          ...(e.JWT_PREVIOUS_PUBLIC_KEY && e.JWT_PREVIOUS_KEY_ID
            ? {
                previous: {
                  publicKey: unescapePem(e.JWT_PREVIOUS_PUBLIC_KEY),
                  keyId: e.JWT_PREVIOUS_KEY_ID,
                },
              }
            : {}),
        }
      : undefined;
  const seedDirector =
    e.SEED_DIRECTOR_NAME && e.SEED_DIRECTOR_EMAIL && e.SEED_DIRECTOR_PASSWORD
      ? {
          name: e.SEED_DIRECTOR_NAME,
          email: e.SEED_DIRECTOR_EMAIL,
          password: e.SEED_DIRECTOR_PASSWORD,
        }
      : undefined;
  return {
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    directUrl: e.DIRECT_URL,
    databaseReplicaUrl: e.DATABASE_REPLICA_URL,
    redisUrl: e.REDIS_URL,
    jwt,
    trustedProxyHops: e.TRUSTED_PROXY_HOPS,
    webBaseUrl: (e.PUBLIC_WEB_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    internalApiToken: e.INTERNAL_API_TOKEN,
    catalogBaseUrl: e.CATALOG_BASE_URL.replace(/\/$/, ''),
    cookieSecure: e.COOKIE_SECURE === 'true',
    suspiciousWindowMinutes: e.SUSPICIOUS_WINDOW_MINUTES,
    seedDirector,
    argon2: {
      memoryKib: e.ARGON2_MEMORY_KIB,
      timeCost: e.ARGON2_TIME_COST,
      parallelism: e.ARGON2_PARALLELISM,
      maxConcurrency: e.ARGON2_MAX_CONCURRENCY,
      maxQueue: e.ARGON2_MAX_QUEUE,
    },
  };
}

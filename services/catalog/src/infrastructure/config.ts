import { z } from 'zod';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** SC-004: ninguna entrada de la caché del origen puede vivir más de 5 min. */
export const MAX_CACHE_TTL_SECONDS = 300;

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const int = (def: number, max?: number) =>
  z.preprocess(
    emptyToUndefined,
    z.coerce
      .number()
      .int()
      .positive()
      .max(max ?? Number.MAX_SAFE_INTEGER)
      .default(def),
  );
const choice = <const T extends readonly [string, ...string[]]>(values: T, def: T[number]) =>
  z.preprocess(emptyToUndefined, z.enum(values).default(def)) as unknown as z.ZodType<T[number]>;

const schema = z
  .object({
    PORT: int(3002),
    LOG_LEVEL: z.string().default('info'),
    NODE_ENV: optionalString,
    DATABASE_URL: z.string().min(1),
    DIRECT_URL: optionalString,
    DATABASE_REPLICA_URL: optionalString,
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
    AUTH_JWKS_URL: z.string().url(),
    PUBLIC_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
    CACHE_TTL_SECONDS: int(MAX_CACHE_TTL_SECONDS, MAX_CACHE_TTL_SECONDS),
    EDGE_MAX_AGE: int(30),
    EDGE_S_MAXAGE: int(60),
    EDGE_SWR: int(120),
    CDN_PURGER: choice(['log', 'noop'], 'log'),
    CDN_PURGE_MODE: choice(['url', 'tag'], 'url'),
    ENROLLMENT_CHECKER: choice(['redis', 'fake'], 'redis'),
    ALLOW_FAKE_ENROLLMENTS: choice(['true', 'false'], 'false'),
  })
  .superRefine((e, ctx) => {
    const need = (key: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message: 'Variable obligatoria' });
    if (e.NODE_ENV === 'production') {
      // Las URLs de purga no pueden apuntar a localhost en producción.
      if (!e.PUBLIC_BASE_URL) need('PUBLIC_BASE_URL');
      if (e.ENROLLMENT_CHECKER === 'fake' && e.ALLOW_FAKE_ENROLLMENTS !== 'true') {
        need('ALLOW_FAKE_ENROLLMENTS');
      }
    }
  });

export interface Config {
  port: number;
  logLevel: string;
  nodeEnv: string | undefined;
  databaseUrl: string;
  directUrl: string | undefined;
  databaseReplicaUrl: string | undefined;
  redisUrl: string;
  authJwksUrl: string;
  publicBaseUrl: string;
  /** TTL base de la caché del origen en segundos (≤ 300). Usar `jitteredTtlSeconds`. */
  cacheTtlSeconds: number;
  /** Cabeceras `Cache-Control` de las rutas públicas (segundos). */
  edge: { maxAge: number; sMaxAge: number; swr: number };
  cdn: { purger: 'log' | 'noop'; mode: 'url' | 'tag' };
  enrollmentChecker: 'redis' | 'fake';
}

/** Valida las variables de entorno. Los mensajes de error nunca incluyen valores. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))];
    throw new ConfigError(`Configuración inválida en: ${keys.join(', ')}`);
  }
  const e = parsed.data;
  return {
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    nodeEnv: e.NODE_ENV,
    databaseUrl: e.DATABASE_URL,
    directUrl: e.DIRECT_URL,
    databaseReplicaUrl: e.DATABASE_REPLICA_URL,
    redisUrl: e.REDIS_URL,
    authJwksUrl: e.AUTH_JWKS_URL,
    publicBaseUrl: (e.PUBLIC_BASE_URL ?? 'http://localhost:8080').replace(/\/$/, ''),
    cacheTtlSeconds: e.CACHE_TTL_SECONDS,
    edge: { maxAge: e.EDGE_MAX_AGE, sMaxAge: e.EDGE_S_MAXAGE, swr: e.EDGE_SWR },
    cdn: { purger: e.CDN_PURGER, mode: e.CDN_PURGE_MODE },
    enrollmentChecker: e.ENROLLMENT_CHECKER,
  };
}

/**
 * TTL con jitter **hacia abajo** (80–100 % del base): ninguna entrada supera el TTL configurado
 * (SC-004) y no caducan todas a la vez (research R-01).
 */
export function jitteredTtlSeconds(
  baseSeconds: number,
  random: () => number = Math.random,
): number {
  const factor = 1 - 0.2 * Math.min(Math.max(random(), 0), 0.999999);
  return Math.max(1, Math.floor(baseSeconds * factor));
}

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
const choice = <const T extends readonly [string, ...string[]]>(values: T, def: T[number]) =>
  z.preprocess(emptyToUndefined, z.enum(values).default(def)) as unknown as z.ZodType<T[number]>;

const schema = z
  .object({
    PORT: int(3004),
    LOG_LEVEL: z.string().default('info'),
    NODE_ENV: optionalString,
    DATABASE_URL: z.string().min(1),
    DIRECT_URL: optionalString,
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
    AUTH_JWKS_URL: z.string().url(),
    CATALOG_BASE_URL: z.string().url(),
    INTERNAL_API_TOKEN: z.string().min(8),
    VIDEO_SIGNER: choice(['fake', 'cloudflare'], 'fake'),
    ALLOW_FAKE_VIDEO: choice(['true', 'false'], 'false'),
    CLOUDFLARE_STREAM_CUSTOMER_CODE: optionalString,
    CLOUDFLARE_STREAM_KEY_ID: optionalString,
    CLOUDFLARE_STREAM_PRIVATE_KEY: optionalString,
    PLAYBACK_TTL_SECONDS: int(3600),
    FLUSH_INTERVAL_MS: int(30_000),
    PARTITION_INTERVAL_MS: int(86_400_000),
  })
  .superRefine((e, ctx) => {
    const need = (key: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message: 'Variable obligatoria' });
    if (e.VIDEO_SIGNER === 'cloudflare') {
      if (!e.CLOUDFLARE_STREAM_CUSTOMER_CODE) need('CLOUDFLARE_STREAM_CUSTOMER_CODE');
      if (!e.CLOUDFLARE_STREAM_KEY_ID) need('CLOUDFLARE_STREAM_KEY_ID');
      if (!e.CLOUDFLARE_STREAM_PRIVATE_KEY) need('CLOUDFLARE_STREAM_PRIVATE_KEY');
    }
    if (e.NODE_ENV === 'production' && e.VIDEO_SIGNER === 'fake' && e.ALLOW_FAKE_VIDEO !== 'true') {
      need('ALLOW_FAKE_VIDEO');
    }
  });

export interface Config {
  port: number;
  logLevel: string;
  databaseUrl: string;
  directUrl: string | undefined;
  redisUrl: string;
  authJwksUrl: string;
  catalogBaseUrl: string;
  internalApiToken: string;
  videoSigner: 'fake' | 'cloudflare';
  cloudflare: { customerCode: string; keyId: string; privateKey: string };
  playbackTtlSeconds: number;
  flushIntervalMs: number;
  partitionIntervalMs: number;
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
    databaseUrl: e.DATABASE_URL,
    directUrl: e.DIRECT_URL,
    redisUrl: e.REDIS_URL,
    authJwksUrl: e.AUTH_JWKS_URL,
    catalogBaseUrl: e.CATALOG_BASE_URL.replace(/\/$/, ''),
    internalApiToken: e.INTERNAL_API_TOKEN,
    videoSigner: e.VIDEO_SIGNER,
    cloudflare: {
      customerCode: e.CLOUDFLARE_STREAM_CUSTOMER_CODE ?? '',
      keyId: e.CLOUDFLARE_STREAM_KEY_ID ?? '',
      privateKey: e.CLOUDFLARE_STREAM_PRIVATE_KEY ?? '',
    },
    playbackTtlSeconds: e.PLAYBACK_TTL_SECONDS,
    flushIntervalMs: e.FLUSH_INTERVAL_MS,
    partitionIntervalMs: e.PARTITION_INTERVAL_MS,
  };
}

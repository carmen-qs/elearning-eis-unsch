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
    PORT: int(3003),
    LOG_LEVEL: z.string().default('info'),
    NODE_ENV: optionalString,
    DATABASE_URL: z.string().min(1),
    DIRECT_URL: optionalString,
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
    AUTH_JWKS_URL: z.string().url(),
    CATALOG_BASE_URL: z.string().url(),
    PAYMENT_GATEWAY: choice(['fake', 'culqi'], 'fake'),
    ALLOW_FAKE_GATEWAY: choice(['true', 'false'], 'false'),
    CULQI_SECRET_KEY: optionalString,
    CULQI_API_URL: z.preprocess(
      emptyToUndefined,
      z.string().url().default('https://api.culqi.com/v2'),
    ),
    PAYMENT_WEBHOOK_SECRET: optionalString,
    PURCHASE_RATE_LIMIT: int(10),
    RECONCILE_INTERVAL_MS: int(30_000),
    EXPIRY_INTERVAL_MS: int(60_000),
  })
  .superRefine((e, ctx) => {
    const need = (key: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message: 'Variable obligatoria' });
    if (e.PAYMENT_GATEWAY === 'culqi') {
      if (!e.CULQI_SECRET_KEY) need('CULQI_SECRET_KEY');
      if (!e.PAYMENT_WEBHOOK_SECRET) need('PAYMENT_WEBHOOK_SECRET');
    }
    if (
      e.NODE_ENV === 'production' &&
      e.PAYMENT_GATEWAY === 'fake' &&
      e.ALLOW_FAKE_GATEWAY !== 'true'
    ) {
      need('ALLOW_FAKE_GATEWAY');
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
  gateway: 'fake' | 'culqi';
  culqi: { secretKey: string; apiUrl: string };
  webhookSecret: string;
  rateLimit: number;
  reconcileIntervalMs: number;
  expiryIntervalMs: number;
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
    gateway: e.PAYMENT_GATEWAY,
    culqi: { secretKey: e.CULQI_SECRET_KEY ?? '', apiUrl: e.CULQI_API_URL.replace(/\/$/, '') },
    webhookSecret: e.PAYMENT_WEBHOOK_SECRET ?? '',
    rateLimit: e.PURCHASE_RATE_LIMIT,
    reconcileIntervalMs: e.RECONCILE_INTERVAL_MS,
    expiryIntervalMs: e.EXPIRY_INTERVAL_MS,
  };
}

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
    CULQI_PUBLIC_KEY: optionalString,
    CULQI_SECRET_KEY: optionalString,
    CULQI_API_URL: z.preprocess(
      emptyToUndefined,
      z.string().url().default('https://api.culqi.com/v2'),
    ),
    PAYMENT_WEBHOOK_SECRET: optionalString,
    // Basic Auth opcional del webhook de Culqi (spec 013): ambas vacías = desactivado.
    CULQI_WEBHOOK_USER: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .max(128)
        .regex(/^[^:\s]+$/)
        .optional(),
    ),
    CULQI_WEBHOOK_PASSWORD: optionalString,
    PURCHASE_RATE_LIMIT: int(10),
    // Spec 018: hojas del Libro de Reclamaciones por IP en la ventana del limitador.
    COMPLAINT_RATE_LIMIT: int(5),
    TRUSTED_PROXY_HOPS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(0).max(5).default(1),
    ),
    RECONCILE_INTERVAL_MS: int(30_000),
    EXPIRY_INTERVAL_MS: int(60_000),
  })
  .superRefine((e, ctx) => {
    const need = (key: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message: 'Variable obligatoria' });
    if (e.PAYMENT_GATEWAY === 'culqi') {
      // Culqi no firma los avisos: no hay secreto de webhook; se re-consulta a la API (ADR-020).
      const sk = /^sk_(test|live)_[A-Za-z0-9]+$/.exec(e.CULQI_SECRET_KEY ?? '');
      const pk = /^pk_(test|live)_[A-Za-z0-9]+$/.exec(e.CULQI_PUBLIC_KEY ?? '');
      if (!sk) need('CULQI_SECRET_KEY');
      if (!pk) need('CULQI_PUBLIC_KEY');
      // Las dos llaves deben ser del mismo entorno, y las de producción solo en producción.
      if (sk && pk && sk[1] !== pk[1]) need('CULQI_PUBLIC_KEY');
      if (sk?.[1] === 'live' && e.NODE_ENV !== 'production') need('CULQI_SECRET_KEY');
    }
    // Las credenciales del webhook van juntas: una sola es un error de configuración.
    if (e.CULQI_WEBHOOK_USER && !e.CULQI_WEBHOOK_PASSWORD) need('CULQI_WEBHOOK_PASSWORD');
    if (e.CULQI_WEBHOOK_PASSWORD && !e.CULQI_WEBHOOK_USER) need('CULQI_WEBHOOK_USER');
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
  culqi: { publicKey: string; secretKey: string; apiUrl: string };
  webhookSecret: string;
  /** Basic Auth del webhook de Culqi; `null` = no se exige. */
  webhookBasicAuth: { user: string; password: string } | null;
  rateLimit: number;
  complaintRateLimit: number;
  /** Saltos de proxy de confianza para la IP del cliente (gateway nginx = 1). */
  trustedProxyHops: number;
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
    culqi: {
      publicKey: e.CULQI_PUBLIC_KEY ?? '',
      secretKey: e.CULQI_SECRET_KEY ?? '',
      apiUrl: e.CULQI_API_URL.replace(/\/$/, ''),
    },
    webhookSecret: e.PAYMENT_WEBHOOK_SECRET ?? '',
    webhookBasicAuth:
      e.CULQI_WEBHOOK_USER && e.CULQI_WEBHOOK_PASSWORD
        ? { user: e.CULQI_WEBHOOK_USER, password: e.CULQI_WEBHOOK_PASSWORD }
        : null,
    rateLimit: e.PURCHASE_RATE_LIMIT,
    complaintRateLimit: e.COMPLAINT_RATE_LIMIT,
    trustedProxyHops: e.TRUSTED_PROXY_HOPS,
    reconcileIntervalMs: e.RECONCILE_INTERVAL_MS,
    expiryIntervalMs: e.EXPIRY_INTERVAL_MS,
  };
}

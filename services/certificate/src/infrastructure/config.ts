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
    PORT: int(3005),
    LOG_LEVEL: z.string().default('info'),
    NODE_ENV: optionalString,
    DATABASE_URL: z.string().min(1),
    DIRECT_URL: optionalString,
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
    AUTH_JWKS_URL: z.string().url(),
    AUTH_BASE_URL: z.string().url(),
    CATALOG_BASE_URL: z.string().url(),
    INTERNAL_API_TOKEN: z.string().min(8),
    PUBLIC_WEB_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
    PDF_STORAGE: choice(['database', 'disk'], 'database'),
    PDF_DIR: optionalString,
    ALLOW_DISK_PDF: choice(['true', 'false'], 'false'),
    CONSUMER_BLOCK_MS: int(2_000),
  })
  .superRefine((e, ctx) => {
    const need = (key: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message: 'Variable obligatoria' });
    if (e.PDF_STORAGE === 'disk' && !e.PDF_DIR) need('PDF_DIR');
    // Sin estado (principio I): el disco local solo es para desarrollo.
    if (e.NODE_ENV === 'production') {
      if (e.PDF_STORAGE === 'disk' && e.ALLOW_DISK_PDF !== 'true') need('ALLOW_DISK_PDF');
      if (!e.PUBLIC_WEB_URL) need('PUBLIC_WEB_URL');
    }
  });

export interface Config {
  port: number;
  logLevel: string;
  databaseUrl: string;
  directUrl: string | undefined;
  redisUrl: string;
  authJwksUrl: string;
  authBaseUrl: string;
  catalogBaseUrl: string;
  internalApiToken: string;
  publicWebUrl: string;
  pdfStorage: 'database' | 'disk';
  pdfDir: string;
  consumerBlockMs: number;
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
    authBaseUrl: e.AUTH_BASE_URL.replace(/\/$/, ''),
    catalogBaseUrl: e.CATALOG_BASE_URL.replace(/\/$/, ''),
    internalApiToken: e.INTERNAL_API_TOKEN,
    publicWebUrl: (e.PUBLIC_WEB_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    pdfStorage: e.PDF_STORAGE,
    pdfDir: e.PDF_DIR ?? '',
    consumerBlockMs: e.CONSUMER_BLOCK_MS,
  };
}

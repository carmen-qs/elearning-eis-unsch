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
const optionalSimilarity = z.preprocess(
  emptyToUndefined,
  z.coerce.number().min(0).max(1).optional(),
);
const choice = <const T extends readonly [string, ...string[]]>(values: T, def: T[number]) =>
  z.preprocess(emptyToUndefined, z.enum(values).default(def)) as unknown as z.ZodType<T[number]>;

const schema = z
  .object({
    PORT: int(3006),
    LOG_LEVEL: z.string().default('info'),
    NODE_ENV: optionalString,
    DATABASE_URL: z.string().min(1),
    DIRECT_URL: optionalString,
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
    AUTH_JWKS_URL: z.string().url(),
    CATALOG_BASE_URL: z.string().url(),
    INTERNAL_API_TOKEN: z.string().min(8),
    EMBEDDING_PROVIDER: choice(['fake', 'local'], 'fake'),
    EMBEDDING_MODEL: z.string().default('Xenova/multilingual-e5-small'),
    EMBEDDING_CACHE_DIR: optionalString,
    LLM_PROVIDER: choice(['fake', 'openai'], 'fake'),
    LLM_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
    LLM_API_KEY: optionalString,
    LLM_MODEL: optionalString,
    LLM_TIMEOUT_MS: int(20_000),
    CAPTIONS_PROVIDER: choice(['fake', 'cloudflare'], 'fake'),
    CAPTIONS_LANGUAGE: z.string().default('es'),
    CLOUDFLARE_ACCOUNT_ID: optionalString,
    CLOUDFLARE_API_TOKEN: optionalString,
    CLOUDFLARE_WEBHOOK_SECRET: optionalString,
    ALLOW_FAKE_AI: choice(['true', 'false'], 'false'),
    MIN_SIMILARITY: optionalSimilarity,
    MESSAGES_PER_HOUR: int(20),
  })
  .superRefine((e, ctx) => {
    const need = (key: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message: 'Variable obligatoria' });
    if (e.LLM_PROVIDER === 'openai') {
      if (!e.LLM_BASE_URL) need('LLM_BASE_URL');
      if (!e.LLM_MODEL) need('LLM_MODEL');
    }
    if (e.CAPTIONS_PROVIDER === 'cloudflare') {
      if (!e.CLOUDFLARE_ACCOUNT_ID) need('CLOUDFLARE_ACCOUNT_ID');
      if (!e.CLOUDFLARE_API_TOKEN) need('CLOUDFLARE_API_TOKEN');
    }
    if (e.NODE_ENV === 'production') {
      const fake =
        e.EMBEDDING_PROVIDER === 'fake' ||
        e.LLM_PROVIDER === 'fake' ||
        e.CAPTIONS_PROVIDER === 'fake';
      if (fake && e.ALLOW_FAKE_AI !== 'true') need('ALLOW_FAKE_AI');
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
  embeddings: { provider: 'fake' | 'local'; model: string; cacheDir: string | undefined };
  llm: {
    provider: 'fake' | 'openai';
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
  };
  captions: {
    provider: 'fake' | 'cloudflare';
    language: string;
    accountId: string;
    apiToken: string;
    webhookSecret: string;
  };
  minSimilarity: number;
  messagesPerHour: number;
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
    embeddings: {
      provider: e.EMBEDDING_PROVIDER,
      model: e.EMBEDDING_MODEL,
      cacheDir: e.EMBEDDING_CACHE_DIR,
    },
    llm: {
      provider: e.LLM_PROVIDER,
      baseUrl: (e.LLM_BASE_URL ?? '').replace(/\/$/, ''),
      apiKey: e.LLM_API_KEY ?? '',
      model: e.LLM_MODEL ?? '',
      timeoutMs: e.LLM_TIMEOUT_MS,
    },
    captions: {
      provider: e.CAPTIONS_PROVIDER,
      language: e.CAPTIONS_LANGUAGE,
      accountId: e.CLOUDFLARE_ACCOUNT_ID ?? '',
      apiToken: e.CLOUDFLARE_API_TOKEN ?? '',
      webhookSecret: e.CLOUDFLARE_WEBHOOK_SECRET ?? '',
    },
    // E5 comprime las similitudes (≈ 0.73 sin relación, ≈ 0.89 con relación): el umbral depende del modelo.
    minSimilarity: e.MIN_SIMILARITY ?? (e.EMBEDDING_PROVIDER === 'local' ? 0.8 : 0.3),
    messagesPerHour: e.MESSAGES_PER_HOUR,
  };
}

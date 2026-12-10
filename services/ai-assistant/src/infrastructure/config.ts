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

/** Llave de Groq para Whisper; si el LLM ya es Groq, se reutiliza la suya. */
const groqKey = (e: {
  GROQ_API_KEY?: string | undefined;
  LLM_BASE_URL?: string | undefined;
  LLM_API_KEY?: string | undefined;
}) => e.GROQ_API_KEY ?? (e.LLM_BASE_URL?.includes('api.groq.com') ? e.LLM_API_KEY : undefined);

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
    // Spec 015: `storage` = VTT propios en el bucket (Whisper); `cloudflare` = opción Stream.
    CAPTIONS_PROVIDER: choice(['fake', 'cloudflare', 'storage'], 'fake'),
    TRANSCRIBER: choice(['fake', 'groq'], 'fake'),
    GROQ_API_KEY: optionalString,
    GROQ_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
    GROQ_WHISPER_MODEL: z.string().default('whisper-large-v3-turbo'),
    S3_BUCKET: optionalString,
    S3_REGION: z.preprocess(emptyToUndefined, z.string().default('us-east-1')),
    S3_ENDPOINT: z.preprocess(emptyToUndefined, z.string().url().optional()),
    S3_FORCE_PATH_STYLE: choice(['true', 'false'], 'false'),
    S3_ACCESS_KEY_ID: optionalString,
    S3_SECRET_ACCESS_KEY: optionalString,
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
    if (e.CAPTIONS_PROVIDER === 'storage') {
      if (!e.S3_BUCKET) need('S3_BUCKET');
      if (e.TRANSCRIBER === 'groq' && !groqKey(e)) need('GROQ_API_KEY');
    }
    if (!e.S3_ACCESS_KEY_ID !== !e.S3_SECRET_ACCESS_KEY) {
      need(e.S3_ACCESS_KEY_ID ? 'S3_SECRET_ACCESS_KEY' : 'S3_ACCESS_KEY_ID');
    }
    if (e.NODE_ENV === 'production') {
      const fake =
        e.EMBEDDING_PROVIDER === 'fake' ||
        e.LLM_PROVIDER === 'fake' ||
        e.CAPTIONS_PROVIDER === 'fake' ||
        (e.CAPTIONS_PROVIDER === 'storage' && e.TRANSCRIBER === 'fake');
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
    provider: 'fake' | 'cloudflare' | 'storage';
    language: string;
    accountId: string;
    apiToken: string;
    webhookSecret: string;
  };
  minSimilarity: number;
  messagesPerHour: number;
  /** Whisper (spec 015). La llave nunca se registra. */
  transcription: { provider: 'fake' | 'groq'; apiKey: string; baseUrl: string; model: string };
  /** Bucket de video (solo con `CAPTIONS_PROVIDER=storage`). */
  s3:
    | {
        bucket: string;
        region: string;
        endpoint: string | undefined;
        forcePathStyle: boolean;
        credentials: { accessKeyId: string; secretAccessKey: string } | undefined;
      }
    | undefined;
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
    transcription: {
      provider: e.TRANSCRIBER,
      apiKey: groqKey(e) ?? '',
      baseUrl: e.GROQ_BASE_URL.replace(/\/$/, ''),
      model: e.GROQ_WHISPER_MODEL,
    },
    s3:
      e.CAPTIONS_PROVIDER === 'storage'
        ? {
            bucket: e.S3_BUCKET!,
            region: e.S3_REGION,
            endpoint: e.S3_ENDPOINT,
            forcePathStyle: e.S3_FORCE_PATH_STYLE === 'true',
            credentials:
              e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY
                ? { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY }
                : undefined,
          }
        : undefined,
  };
}

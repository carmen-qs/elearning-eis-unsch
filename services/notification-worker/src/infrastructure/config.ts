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

const DEFAULT_FROM = 'EIS UNSCH <no-responder@eis.unsch.edu.pe>';

const schema = z
  .object({
    PORT: int(3007),
    LOG_LEVEL: z.string().default('info'),
    NODE_ENV: optionalString,
    DATABASE_URL: z.string().min(1),
    DIRECT_URL: optionalString,
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
    AUTH_BASE_URL: z.string().url(),
    CATALOG_BASE_URL: z.string().url(),
    INTERNAL_API_TOKEN: z.string().min(8),
    PUBLIC_WEB_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
    EMAIL_SENDER: choice(['smtp', 'ses', 'fake'], 'smtp'),
    // SES (demo en AWS, spec 013): región del servicio; las credenciales vienen del rol de la tarea.
    SES_REGION: optionalString,
    ALLOW_FAKE_EMAIL: choice(['true', 'false'], 'false'),
    SMTP_HOST: optionalString,
    SMTP_PORT: int(1025),
    SMTP_SECURE: choice(['true', 'false'], 'false'),
    SMTP_USER: optionalString,
    SMTP_PASS: optionalString,
    MAIL_FROM: optionalString,
    MAX_ATTEMPTS: int(5),
    CLAIM_IDLE_MS: int(30_000),
    EXPIRY_NOTICE_DAYS: int(3),
    EXPIRY_NOTICE_INTERVAL_MS: int(3_600_000),
  })
  .superRefine((e, ctx) => {
    const need = (key: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message: 'Variable obligatoria' });
    if (e.EMAIL_SENDER === 'smtp' && !e.SMTP_HOST) need('SMTP_HOST');
    if (e.SMTP_USER && !e.SMTP_PASS) need('SMTP_PASS');
    if (e.EMAIL_SENDER === 'ses') {
      // Con SES el remitente debe ser de un dominio verificado: no se usa el valor por defecto.
      if (!e.SES_REGION) need('SES_REGION');
      if (!e.MAIL_FROM) need('MAIL_FROM');
    }
    if (e.NODE_ENV === 'production') {
      if (!e.PUBLIC_WEB_URL) need('PUBLIC_WEB_URL');
      if (e.EMAIL_SENDER === 'fake' && e.ALLOW_FAKE_EMAIL !== 'true') need('ALLOW_FAKE_EMAIL');
    }
  });

export interface Config {
  port: number;
  logLevel: string;
  databaseUrl: string;
  directUrl: string | undefined;
  redisUrl: string;
  authBaseUrl: string;
  catalogBaseUrl: string;
  internalApiToken: string;
  webUrl: string;
  emailSender: 'smtp' | 'ses' | 'fake';
  ses: { region: string; from: string };
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user: string | undefined;
    password: string | undefined;
    from: string;
  };
  maxAttempts: number;
  claimIdleMs: number;
  expiryNoticeDays: number;
  expiryNoticeIntervalMs: number;
}

/** Valida las variables de entorno. Los mensajes de error nunca incluyen valores. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))];
    throw new ConfigError(`Configuración inválida en: ${keys.join(', ')}`);
  }
  const e = parsed.data;
  const from = e.MAIL_FROM ?? DEFAULT_FROM;
  return {
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    directUrl: e.DIRECT_URL,
    redisUrl: e.REDIS_URL,
    authBaseUrl: e.AUTH_BASE_URL.replace(/\/$/, ''),
    catalogBaseUrl: e.CATALOG_BASE_URL.replace(/\/$/, ''),
    internalApiToken: e.INTERNAL_API_TOKEN,
    webUrl: (e.PUBLIC_WEB_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    emailSender: e.EMAIL_SENDER,
    smtp: {
      host: e.SMTP_HOST ?? '',
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE === 'true',
      user: e.SMTP_USER,
      password: e.SMTP_PASS,
      from,
    },
    ses: { region: e.SES_REGION ?? '', from },
    maxAttempts: e.MAX_ATTEMPTS,
    claimIdleMs: e.CLAIM_IDLE_MS,
    expiryNoticeDays: e.EXPIRY_NOTICE_DAYS,
    expiryNoticeIntervalMs: e.EXPIRY_NOTICE_INTERVAL_MS,
  };
}

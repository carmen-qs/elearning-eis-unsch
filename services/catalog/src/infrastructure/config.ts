import { z } from 'zod';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** Spec 015: tope de un video (2 GB y 60 min). */
export const MAX_VIDEO_BYTES = 2_147_483_648;
export const MAX_VIDEO_SECONDS = 3_600;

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
    // Spec 017: base de auth para su API interna; por defecto, el origen de AUTH_JWKS_URL.
    AUTH_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
    PUBLIC_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
    CACHE_TTL_SECONDS: int(MAX_CACHE_TTL_SECONDS, MAX_CACHE_TTL_SECONDS),
    EDGE_MAX_AGE: int(30),
    EDGE_S_MAXAGE: int(60),
    EDGE_SWR: int(120),
    CDN_PURGER: choice(['log', 'noop'], 'log'),
    CDN_PURGE_MODE: choice(['url', 'tag'], 'url'),
    INTERNAL_API_TOKEN: optionalString,
    ENROLLMENT_CHECKER: choice(['redis', 'fake', 'projected'], 'redis'),
    ALLOW_FAKE_ENROLLMENTS: choice(['true', 'false'], 'false'),
    // Spec 015: `s3` = subida directa a S3/MinIO; `stream` = opción Cloudflare Stream (asignar UID).
    VIDEO_STORAGE: choice(['s3', 'stream'], 'stream'),
    S3_BUCKET: optionalString,
    S3_REGION: z.preprocess(emptyToUndefined, z.string().default('us-east-1')),
    S3_ENDPOINT: z.preprocess(emptyToUndefined, z.string().url().optional()),
    S3_PUBLIC_ENDPOINT: z.preprocess(emptyToUndefined, z.string().url().optional()),
    S3_FORCE_PATH_STYLE: choice(['true', 'false'], 'false'),
    S3_ACCESS_KEY_ID: optionalString,
    S3_SECRET_ACCESS_KEY: optionalString,
    VIDEO_MAX_BYTES: int(MAX_VIDEO_BYTES, MAX_VIDEO_BYTES),
    VIDEO_MAX_SECONDS: int(MAX_VIDEO_SECONDS, MAX_VIDEO_SECONDS),
  })
  .superRefine((e, ctx) => {
    const need = (key: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message: 'Variable obligatoria' });
    if (e.VIDEO_STORAGE === 's3' && !e.S3_BUCKET) need('S3_BUCKET');
    if (!e.S3_ACCESS_KEY_ID !== !e.S3_SECRET_ACCESS_KEY) {
      need(e.S3_ACCESS_KEY_ID ? 'S3_SECRET_ACCESS_KEY' : 'S3_ACCESS_KEY_ID');
    }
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
  /** Token de servicio a servicio del endpoint interno; sin él el endpoint responde 404. */
  internalApiToken: string | undefined;
  /** Spec 017 (R-06): base de auth para `GET /internal/users/{id}/profile`. */
  authBaseUrl: string;
  enrollmentChecker: 'redis' | 'fake' | 'projected';
  video: VideoConfig;
}

/** Almacenamiento compatible con S3. En la nube sin endpoint ni llaves (rol de la tarea). */
export interface S3Config {
  bucket: string;
  region: string;
  /** Endpoint con el que opera el servicio (MinIO: `http://minio:9000`). */
  endpoint: string | undefined;
  /** Endpoint que abre el navegador en las URLs prefirmadas (la firma incluye el host). */
  publicEndpoint: string | undefined;
  forcePathStyle: boolean;
  credentials: { accessKeyId: string; secretAccessKey: string } | undefined;
}

export interface VideoConfig {
  storage: 's3' | 'stream';
  s3: S3Config | undefined;
  maxBytes: number;
  maxSeconds: number;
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
    internalApiToken: e.INTERNAL_API_TOKEN,
    authBaseUrl: (e.AUTH_BASE_URL ?? new URL(e.AUTH_JWKS_URL).origin).replace(/\/$/, ''),
    enrollmentChecker: e.ENROLLMENT_CHECKER,
    video: {
      storage: e.VIDEO_STORAGE,
      s3:
        e.VIDEO_STORAGE === 's3'
          ? {
              bucket: e.S3_BUCKET!,
              region: e.S3_REGION,
              endpoint: e.S3_ENDPOINT,
              publicEndpoint: e.S3_PUBLIC_ENDPOINT,
              forcePathStyle: e.S3_FORCE_PATH_STYLE === 'true',
              credentials:
                e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY
                  ? { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY }
                  : undefined,
            }
          : undefined,
      maxBytes: e.VIDEO_MAX_BYTES,
      maxSeconds: e.VIDEO_MAX_SECONDS,
    },
  };
}

export { jitteredTtlSeconds } from '../domain/cache-ttl.js';

import { pino, type DestinationStream, type Logger } from 'pino';

export type { Logger };

// Redacción defensiva (spec 013): ningún servicio registra cabeceras a propósito, pero si un objeto con
// `authorization`, `cookie` o una contraseña llega al logger, su valor no sale a la consola ni a CloudWatch.
// Spec 015: tampoco llaves privadas ni de API.
const REDACT_PATHS = [
  'authorization',
  'cookie',
  'password',
  'privateKey',
  'apiKey',
  'secretAccessKey',
  'headers.authorization',
  'headers.cookie',
  '*.authorization',
  '*.cookie',
  '*.password',
  '*.privateKey',
  '*.apiKey',
  '*.secretAccessKey',
  '*.headers.authorization',
  '*.headers.cookie',
];

const CENSOR = '[redactado]';

// Spec 015 (SC-007): las URLs firmadas (S3/MinIO y CloudFront), los PEM privados y las llaves de Groq pueden
// colarse dentro de textos (un mensaje de error, una URL registrada). Se borra solo la parte secreta.
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, CENSOR],
  [/(X-Amz-(?:Signature|Credential|Security-Token)=)[^&\s"']+/gi, `$1${CENSOR}`],
  [/([?&](?:Signature|Key-Pair-Id|Policy)=)[^&\s"']+/g, `$1${CENSOR}`],
  [/\bgsk_[A-Za-z0-9]+/g, `gsk_${CENSOR}`],
];

export function scrubSecrets(text: string): string {
  let out = text;
  for (const [re, repl] of SECRET_PATTERNS) out = out.replace(re, repl);
  return out;
}

const MAX_DEPTH = 6;

function scrubValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubSecrets(value);
  if (depth >= MAX_DEPTH || value === null || typeof value !== 'object') return value;
  if (value instanceof Error) {
    return {
      type: value.name,
      message: scrubSecrets(value.message),
      ...(value.stack ? { stack: scrubSecrets(value.stack) } : {}),
    };
  }
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1));
  if (value instanceof Date || Buffer.isBuffer(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = scrubValue(v, depth + 1);
  return out;
}

export function createLogger(
  service: string,
  level = process.env['LOG_LEVEL'] ?? 'info',
  destination?: DestinationStream,
): Logger {
  const options = {
    name: service,
    level,
    redact: { paths: REDACT_PATHS, censor: CENSOR },
    formatters: {
      log: (obj: Record<string, unknown>) => scrubValue(obj) as Record<string, unknown>,
    },
    hooks: {
      logMethod(this: Logger, args: unknown[], method: (...a: unknown[]) => void) {
        method.apply(
          this,
          args.map((a) => (typeof a === 'string' ? scrubSecrets(a) : a)),
        );
      },
    },
  };
  return destination ? pino(options, destination) : pino(options);
}

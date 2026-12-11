import { pino, type DestinationStream, type Logger } from 'pino';

export type { Logger };

// Redacción defensiva (spec 013): ningún servicio registra cabeceras a propósito, pero si un objeto con
// `authorization`, `cookie` o una contraseña llega al logger, su valor no sale a la consola ni a CloudWatch.
const REDACT_PATHS = [
  'authorization',
  'cookie',
  'password',
  'headers.authorization',
  'headers.cookie',
  '*.authorization',
  '*.cookie',
  '*.password',
  '*.headers.authorization',
  '*.headers.cookie',
];

export function createLogger(
  service: string,
  level = process.env['LOG_LEVEL'] ?? 'info',
  destination?: DestinationStream,
): Logger {
  const options = { name: service, level, redact: { paths: REDACT_PATHS, censor: '[redactado]' } };
  return destination ? pino(options, destination) : pino(options);
}

/** data-model.md `sessions.end_reason`. */
export const SESSION_END_REASONS = [
  'logout',
  'limit_exceeded',
  'password_reset',
  'expired',
  'token_reuse',
  'role_changed',
] as const;
export type SessionEndReason = (typeof SESSION_END_REASONS)[number];

/** FR-009: máximo de sesiones activas por cuenta. */
export const MAX_ACTIVE_SESSIONS = 2;

/** Token de acceso 15 min; refresh 7 días deslizantes con tope absoluto de 30 días (research R-02). */
export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_SECONDS = 7 * 24 * 3600;
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 3600;

/**
 * Ventana de gracia: dentro de estos segundos, presentar el refresh token anterior se trata como
 * una rotación concurrente legítima (varias pestañas) y no como robo.
 */
export const REFRESH_REUSE_GRACE_SECONDS = 10;

/** data-model.md `sessions.device`: máximo 255 caracteres. */
export const MAX_DEVICE_LENGTH = 255;
const UNKNOWN_DEVICE = 'Dispositivo desconocido';

/**
 * Caracteres de control y de formato (saltos de línea, NUL, marcas de dirección de texto, espacios
 * de ancho cero) y separadores de línea Unicode: la Dirección verá este texto (US6) y llega al
 * historial y a los logs, así que no puede inyectar líneas ni ocultar contenido.
 */
const UNSAFE_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const clean = (v?: string | null) => (v ?? '').replace(UNSAFE_CHARS, '').trim();

/** Etiqueta del dispositivo: el nombre dado por el cliente, si no el User-Agent, si no un texto por defecto. */
export function deviceLabel(userAgent?: string | null, deviceName?: string | null): string {
  const label = (clean(deviceName) || clean(userAgent) || UNKNOWN_DEVICE).slice(
    0,
    MAX_DEVICE_LENGTH,
  );
  return label || UNKNOWN_DEVICE;
}

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const REFRESH_RE = new RegExp(`^(${UUID})\\.(${UUID})\\.([A-Za-z0-9_-]+)$`);

/**
 * El refresh viaja como `uid.sid.token`: el uid y el sid permiten ubicar la sesión en Redis sin
 * buscar por token; solo el token es secreto y solo se guarda su hash.
 */
export function encodeRefreshToken(userId: string, sid: string, token: string): string {
  return `${userId}.${sid}.${token}`;
}

export function decodeRefreshToken(
  raw: string,
): { userId: string; sid: string; token: string } | null {
  const m = REFRESH_RE.exec(raw);
  return m ? { userId: m[1]!, sid: m[2]!, token: m[3]! } : null;
}

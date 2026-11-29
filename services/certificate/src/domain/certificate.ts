/** Alfabeto de 32 símbolos sin ambiguos (sin 0/O, 1/I): 5 bits por carácter, 12 caracteres = 60 bits. */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_PREFIX = 'EIS';
const GROUP_RE = '[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}';
const CODE_RE = new RegExp(`^${CODE_PREFIX}-${GROUP_RE}-${GROUP_RE}-${GROUP_RE}$`);

/** 12 símbolos (índices 0–31) → `EIS-XXXX-XXXX-XXXX`. */
export function formatCode(symbols: number[]): string {
  if (symbols.length !== 12 || symbols.some((s) => !Number.isInteger(s) || s < 0 || s > 31)) {
    throw new RangeError('Se necesitan 12 símbolos entre 0 y 31');
  }
  const chars = symbols.map((s) => CODE_ALPHABET[s] as string).join('');
  return `${CODE_PREFIX}-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

/**
 * Normaliza lo que escribe una persona (minúsculas, espacios, guiones omitidos) al formato canónico.
 * Devuelve `null` si no tiene la forma de un código: el llamador no distingue "mal escrito" de "no existe".
 */
export function normalizeCode(input: string): string | null {
  const compact = input.toUpperCase().replace(/[\s-]/g, '');
  if (!compact.startsWith(CODE_PREFIX) || compact.length !== CODE_PREFIX.length + 12) return null;
  const body = compact.slice(CODE_PREFIX.length);
  const code = `${CODE_PREFIX}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
  return CODE_RE.test(code) ? code : null;
}

export interface CertificateContent {
  code: string;
  userId: string;
  courseId: string;
  userName: string;
  courseTitle: string;
  teacherName: string;
  completedAt: Date;
  issuedAt: Date;
}

/** Texto canónico sobre el que se calcula el hash de contenido (DA-006). Separador `\u0000`: no aparece en los datos. */
export function canonicalContent(c: CertificateContent): string {
  return [
    c.code,
    c.userId,
    c.courseId,
    c.userName,
    c.courseTitle,
    c.teacherName,
    c.completedAt.toISOString(),
    c.issuedAt.toISOString(),
  ].join('\u0000');
}

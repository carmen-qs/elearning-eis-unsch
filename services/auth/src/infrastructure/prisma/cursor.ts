import { DomainError } from '../../domain/errors.js';

/** Cursor opaco de paginación por (createdAt, id), del más reciente al más antiguo. */
export const encodeCursor = (r: { createdAt: Date; id: string }) =>
  Buffer.from(JSON.stringify({ t: r.createdAt.toISOString(), id: r.id })).toString('base64url');

export const decodeCursor = (c: string): { t: Date; id: string } | null => {
  try {
    const o = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as { t: string; id: string };
    const t = new Date(o.t);
    return Number.isNaN(t.getTime()) || typeof o.id !== 'string' ? null : { t, id: o.id };
  } catch {
    return null;
  }
};

/** Decodifica o responde 400: un cursor manipulado no debe devolver la primera página en silencio. */
export function requireCursor(c: string | undefined): { t: Date; id: string } | null {
  if (c === undefined) return null;
  const cur = decodeCursor(c);
  if (!cur) throw new DomainError('VALIDATION_ERROR', 'El cursor no es válido');
  return cur;
}

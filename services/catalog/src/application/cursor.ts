import { DomainError } from '../domain/errors.js';

/** Cursor opaco de paginación por claves (marca de tiempo + id): estable ante inserciones. */
export interface CursorKey {
  /** ISO 8601 de la columna de orden. */
  t: string;
  i: string;
}

export const encodeCursor = (k: CursorKey) => Buffer.from(JSON.stringify(k)).toString('base64url');

export function decodeCursor(cursor: string): CursorKey {
  try {
    const k = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<CursorKey>;
    if (typeof k.t === 'string' && typeof k.i === 'string' && !Number.isNaN(Date.parse(k.t))) {
      return { t: k.t, i: k.i };
    }
  } catch {
    // cae al error de abajo
  }
  throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', [
    { campo: 'cursor', motivo: 'El cursor de paginación no es válido' },
  ]);
}

export const isValidCursor = (cursor: string): boolean => {
  try {
    decodeCursor(cursor);
    return true;
  } catch {
    return false;
  }
};

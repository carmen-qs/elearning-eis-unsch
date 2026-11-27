import { DomainError } from '../../domain/errors.js';
import { checkToken } from '../../domain/email-token.js';
import type { EmailTokenRecord } from '../ports/email-token-repository.js';

export const MSG_TOKEN_UNKNOWN = 'El enlace no es válido. Solicita uno nuevo.';
export const MSG_TOKEN_USED = 'Este enlace ya fue usado. Si lo necesitas, solicita uno nuevo.';
export const MSG_TOKEN_EXPIRED = 'El enlace venció. Solicita uno nuevo.';

/** Lanza TOKEN_INVALID con el motivo (desconocido, usado o vencido) si el token no es utilizable. */
export function assertTokenUsable(record: EmailTokenRecord | null, now: Date): EmailTokenRecord {
  if (!record) throw new DomainError('TOKEN_INVALID', MSG_TOKEN_UNKNOWN);
  const state = checkToken(record, now);
  if (state === 'used') throw new DomainError('TOKEN_INVALID', MSG_TOKEN_USED);
  if (state === 'expired') throw new DomainError('TOKEN_INVALID', MSG_TOKEN_EXPIRED);
  return record;
}

import { createHash, randomBytes } from 'node:crypto';
import type { OpaqueTokens } from '../../application/ports/opaque-tokens.js';

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Tokens de 32 bytes aleatorios (base64url). Solo se guarda su SHA-256 (`email_tokens.token_hash`). */
export class CryptoOpaqueTokens implements OpaqueTokens {
  generate() {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: sha256Hex(token) };
  }
  hash(token: string): string {
    return sha256Hex(token);
  }
}

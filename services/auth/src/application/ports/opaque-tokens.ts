/** Tokens opacos aleatorios (verificación, recuperación, refresh) y su hash SHA-256. */
export interface OpaqueTokens {
  generate(): { token: string; hash: string };
  hash(token: string): string;
}

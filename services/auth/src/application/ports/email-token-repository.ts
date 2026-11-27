import type { EmailTokenType } from '../../domain/email-token.js';

export type { EmailTokenType };

export interface EmailTokenRecord {
  id: string;
  userId: string;
  type: EmailTokenType;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export interface NewEmailToken {
  userId: string;
  type: EmailTokenType;
  tokenHash: string;
  expiresAt: Date;
}

export interface EmailTokenRepository {
  create(token: NewEmailToken): Promise<EmailTokenRecord>;
  findByHash(tokenHash: string, type: EmailTokenType): Promise<EmailTokenRecord | null>;
  /** Marca el token como usado de forma atómica; devuelve false si ya estaba usado. */
  consume(id: string, at: Date): Promise<boolean>;
  /** Invalida los tokens vigentes de ese tipo (uno nuevo reemplaza a los anteriores). */
  invalidateAll(userId: string, type: EmailTokenType, at: Date): Promise<void>;
}

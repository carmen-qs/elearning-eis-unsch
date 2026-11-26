import type {
  EmailTokenRecord,
  EmailTokenRepository,
  EmailTokenType,
  NewEmailToken,
} from '../../application/ports/email-token-repository.js';
import type { AuthPrismaClient, Clients } from './client.js';

type Row = Awaited<ReturnType<AuthPrismaClient['emailToken']['findFirstOrThrow']>>;

const toRecord = (r: Row): EmailTokenRecord => ({
  id: r.id,
  userId: r.userId,
  type: r.type,
  tokenHash: r.tokenHash,
  expiresAt: r.expiresAt,
  usedAt: r.usedAt,
  createdAt: r.createdAt,
});

/**
 * Todo va al primario: un token se consulta o consume justo después de crearse, y el retraso de
 * replicación podría hacerlo "desconocido" (research R-16).
 */
export class PrismaEmailTokenRepository implements EmailTokenRepository {
  constructor(private readonly db: Clients<AuthPrismaClient>) {}

  async create(token: NewEmailToken) {
    return toRecord(await this.db.write.emailToken.create({ data: token }));
  }
  async findByHash(tokenHash: string, type: EmailTokenType) {
    const r = await this.db.write.emailToken.findFirst({ where: { tokenHash, type } });
    return r ? toRecord(r) : null;
  }
  async consume(id: string, at: Date) {
    // Atómico: solo uno de dos consumos simultáneos actualiza la fila.
    const res = await this.db.write.emailToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: at },
    });
    return res.count === 1;
  }
  async invalidateAll(userId: string, type: EmailTokenType, at: Date) {
    await this.db.write.emailToken.updateMany({
      where: { userId, type, usedAt: null },
      data: { usedAt: at },
    });
  }
}

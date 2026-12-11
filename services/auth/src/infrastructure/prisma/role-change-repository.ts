import { DomainError } from '../../domain/errors.js';
import type { Role } from '../../domain/role.js';
import type {
  RoleChangeRepository,
  RoleChangeSource,
} from '../../application/ports/role-change-repository.js';
import type { AuthPrismaClient, Clients } from './client.js';
import { toRecord } from './user-repository.js';

export class PrismaRoleChangeRepository implements RoleChangeRepository {
  constructor(private readonly db: Clients<AuthPrismaClient>) {}

  async change(input: {
    targetUserId: string;
    changedBy: string;
    toRole: Role;
    source?: RoleChangeSource;
  }) {
    // Transacción en el primario: el cambio de rol y su registro nunca quedan a medias.
    return this.db.write.$transaction(async (tx) => {
      const current = await tx.user.findUnique({ where: { id: input.targetUserId } });
      if (!current)
        throw new DomainError('NOT_FOUND', 'No existe una cuenta con ese identificador');
      const updated = await tx.user.update({
        where: { id: current.id },
        data: { role: input.toRole },
      });
      await tx.roleChange.create({
        data: {
          targetUserId: current.id,
          changedBy: input.changedBy,
          fromRole: current.role,
          toRole: input.toRole,
          source: input.source ?? 'manual',
        },
      });
      return toRecord(updated);
    });
  }
}

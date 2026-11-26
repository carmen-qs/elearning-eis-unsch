import { DomainError } from '../../domain/errors.js';
import type { Role } from '../../domain/role.js';
import type {
  NewUser,
  UserRecord,
  UserRepository,
} from '../../application/ports/user-repository.js';
import type { AuthPrismaClient, Clients } from './client.js';

type Row = Awaited<ReturnType<AuthPrismaClient['user']['findFirstOrThrow']>>;

export const toRecord = (r: Row): UserRecord => ({
  id: r.id,
  name: r.name,
  email: r.email,
  passwordHash: r.passwordHash,
  role: r.role,
  emailVerifiedAt: r.emailVerifiedAt,
  createdAt: r.createdAt,
});

const isUniqueViolation = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

export class PrismaUserRepository implements UserRepository {
  constructor(private readonly db: Clients<AuthPrismaClient>) {}

  // ADR-014: las consultas de autenticación leen SIEMPRE del primario. Una réplica con retraso
  // podría aceptar una contraseña ya cambiada o dar un rol/verificación desactualizados.
  async findByEmail(email: string) {
    const r = await this.db.write.user.findUnique({ where: { email } });
    return r ? toRecord(r) : null;
  }
  async findById(id: string) {
    const r = await this.db.write.user.findUnique({ where: { id } });
    return r ? toRecord(r) : null;
  }
  async hasDirector() {
    return (await this.db.write.user.count({ where: { role: 'director' } })) > 0;
  }

  // Escrituras: siempre el primario. La unicidad de `users.email` la impone la base de datos.
  async create(user: NewUser) {
    try {
      const r = await this.db.write.user.create({
        data: {
          name: user.name,
          email: user.email,
          passwordHash: user.passwordHash,
          role: user.role,
          emailVerifiedAt: user.emailVerifiedAt ?? null,
        },
      });
      return toRecord(r);
    } catch (e) {
      if (isUniqueViolation(e)) throw new DomainError('EMAIL_IN_USE', 'El correo ya está en uso');
      throw e;
    }
  }
  async markEmailVerified(id: string, at: Date) {
    await this.db.write.user.update({ where: { id }, data: { emailVerifiedAt: at } });
  }
  async updatePassword(id: string, passwordHash: string) {
    await this.db.write.user.update({ where: { id }, data: { passwordHash } });
  }
  async updateRole(id: string, role: Role) {
    return toRecord(await this.db.write.user.update({ where: { id }, data: { role } }));
  }
}

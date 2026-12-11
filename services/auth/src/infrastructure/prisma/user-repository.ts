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

  /** Spec 017: docentes por nombre (cursor por nombre e id); `since` es la última vez que obtuvo el rol. */
  async listTeachers(filter: { q?: string }, opts: { limit: number; cursor?: string }) {
    let after: { n: string; id: string } | null = null;
    if (opts.cursor) {
      try {
        after = JSON.parse(Buffer.from(opts.cursor, 'base64url').toString('utf8')) as {
          n: string;
          id: string;
        };
      } catch {
        after = null;
      }
      if (!after || typeof after.n !== 'string' || typeof after.id !== 'string')
        throw new DomainError('VALIDATION_ERROR', 'El cursor no es válido');
    }
    const like = filter.q ? `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const rows = await this.db.read.$queryRaw<
      Array<{ id: string; name: string; email: string; since: Date }>
    >`
      SELECT u.id, u.name, u.email,
             COALESCE((SELECT max(rc.created_at) FROM auth.role_changes rc
                        WHERE rc.target_user_id = u.id AND rc.to_role = 'teacher'), u.created_at) AS since
        FROM auth.users u
       WHERE u.role = 'teacher'
         AND (${like}::text IS NULL OR u.name ILIKE ${like} OR u.email ILIKE ${like})
         AND (${after?.n ?? null}::text IS NULL OR (u.name, u.id) > (${after?.n ?? ''}, ${after?.id ?? '00000000-0000-0000-0000-000000000000'}::uuid))
       ORDER BY u.name, u.id
       LIMIT ${opts.limit + 1}`;
    const items = rows.slice(0, opts.limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        rows.length > opts.limit && last
          ? Buffer.from(JSON.stringify({ n: last.name, id: last.id })).toString('base64url')
          : null,
    };
  }
}

import { DomainError } from '../../domain/errors.js';
import type { InvitationStatus } from '../../domain/teacher-invitation.js';
import type {
  AcceptAs,
  NewTeacherInvitation,
  TeacherInvitationRecord,
  TeacherInvitationRepository,
} from '../../application/ports/teacher-invitation-repository.js';
import type { UserRecord } from '../../application/ports/user-repository.js';
import type { AuthPrismaClient, Clients } from './client.js';
import { encodeCursor, requireCursor } from './cursor.js';
import { toRecord } from './user-repository.js';

const isUniqueViolation = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

type Row = Awaited<ReturnType<AuthPrismaClient['teacherInvitation']['findUniqueOrThrow']>>;
const toInv = (r: Row): TeacherInvitationRecord => ({ ...r });

/** Spec 017 (data-model.md §1.2). Lecturas y escrituras en el primario: un token recién creado debe verse ya. */
export class PrismaTeacherInvitationRepository implements TeacherInvitationRepository {
  constructor(private readonly db: Clients<AuthPrismaClient>) {}

  async create(i: NewTeacherInvitation) {
    try {
      return toInv(
        await this.db.write.teacherInvitation.create({
          data: {
            email: i.email,
            name: i.name,
            tokenHash: i.tokenHash,
            expiresAt: i.expiresAt,
            invitedBy: i.invitedBy,
            lastSentAt: i.now,
            createdAt: i.now,
          },
        }),
      );
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new DomainError(
          'INVITATION_PENDING',
          'Ya hay una invitación pendiente para ese correo',
        );
      }
      throw e;
    }
  }

  async findById(id: string) {
    const r = await this.db.write.teacherInvitation.findUnique({ where: { id } });
    return r ? toInv(r) : null;
  }

  async findByTokenHash(tokenHash: string) {
    const r = await this.db.write.teacherInvitation.findUnique({ where: { tokenHash } });
    return r ? toInv(r) : null;
  }

  async list(
    filter: { status?: InvitationStatus; now: Date },
    opts: { limit: number; cursor?: string },
  ) {
    const cur = requireCursor(opts.cursor);
    const byStatus =
      filter.status === 'expired'
        ? {
            OR: [
              { status: 'expired' as const },
              { status: 'pending' as const, expiresAt: { lte: filter.now } },
            ],
          }
        : filter.status === 'pending'
          ? { status: 'pending' as const, expiresAt: { gt: filter.now } }
          : filter.status
            ? { status: filter.status }
            : {};
    const rows = await this.db.read.teacherInvitation.findMany({
      where: {
        AND: [
          byStatus,
          cur
            ? {
                OR: [{ createdAt: { lt: cur.t } }, { createdAt: cur.t, id: { lt: cur.id } }],
              }
            : {},
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });
    const items = rows.slice(0, opts.limit).map(toInv);
    const last = items.at(-1);
    return {
      items,
      nextCursor: rows.length > opts.limit && last ? encodeCursor(last) : null,
    };
  }

  async renew(id: string, tokenHash: string, expiresAt: Date, now: Date) {
    const { count } = await this.db.write.teacherInvitation.updateMany({
      where: { id, status: { in: ['pending', 'expired'] } },
      data: {
        tokenHash,
        expiresAt,
        status: 'pending',
        lastSentAt: now,
        resendCount: { increment: 1 },
      },
    });
    return count === 1 ? this.findById(id) : null;
  }

  async revoke(id: string, now: Date) {
    const { count } = await this.db.write.teacherInvitation.updateMany({
      where: { id, status: 'pending', expiresAt: { gt: now } },
      data: { status: 'revoked', revokedAt: now },
    });
    return count === 1 ? this.findById(id) : null;
  }

  async accept(inv: TeacherInvitationRecord, as: AcceptAs, now: Date): Promise<UserRecord | null> {
    try {
      return await this.db.write.$transaction(async (tx) => {
        // Consumo atómico: de dos peticiones simultáneas solo una actualiza la fila.
        const { count } = await tx.teacherInvitation.updateMany({
          where: { id: inv.id, status: 'pending', expiresAt: { gt: now } },
          data: { status: 'accepted', acceptedAt: now },
        });
        if (count === 0) return null;
        let user;
        if ('newUser' in as) {
          user = await tx.user.create({
            data: {
              name: as.newUser.name,
              email: as.newUser.email,
              passwordHash: as.newUser.passwordHash,
              role: 'teacher',
              emailVerifiedAt: as.newUser.emailVerifiedAt ?? now,
            },
          });
          await tx.roleChange.create({
            data: {
              targetUserId: user.id,
              changedBy: inv.invitedBy,
              fromRole: 'student',
              toRole: 'teacher',
              source: 'invitation',
              createdAt: now,
            },
          });
        } else {
          const current = await tx.user.findUniqueOrThrow({ where: { id: as.userId } });
          user = current;
          if (current.role !== 'teacher') {
            user = await tx.user.update({ where: { id: current.id }, data: { role: 'teacher' } });
            await tx.roleChange.create({
              data: {
                targetUserId: current.id,
                changedBy: inv.invitedBy,
                fromRole: current.role,
                toRole: 'teacher',
                source: 'invitation',
                createdAt: now,
              },
            });
          }
        }
        await tx.teacherInvitation.update({
          where: { id: inv.id },
          data: { acceptedUserId: user.id },
        });
        // FR-011: la postulación pendiente de esa cuenta queda resuelta por la invitación.
        await tx.teacherApplication.updateMany({
          where: { userId: user.id, status: 'pending' },
          data: { status: 'approved_by_invitation', decidedBy: inv.invitedBy, decidedAt: now },
        });
        return toRecord(user);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new DomainError('EMAIL_IN_USE', 'El correo ya está en uso');
      throw e;
    }
  }

  async expireDue(now: Date) {
    const rows = await this.db.write.$queryRaw<Row[]>`
      UPDATE auth.teacher_invitations SET status = 'expired'
       WHERE status = 'pending' AND expires_at <= ${now}
      RETURNING id, email, name, token_hash AS "tokenHash", status, expires_at AS "expiresAt",
                invited_by AS "invitedBy", resend_count AS "resendCount", last_sent_at AS "lastSentAt",
                accepted_user_id AS "acceptedUserId", accepted_at AS "acceptedAt",
                revoked_at AS "revokedAt", created_at AS "createdAt"`;
    return rows.map(toInv);
  }
}

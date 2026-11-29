import type { AuthMetrics, MetricsReader } from '../../application/ports/metrics-reader.js';
import type { AuthPrismaClient, Clients } from './client.js';

/** Conteos agregados (sin datos personales). Van a la réplica si existe: son estadísticas, no autenticación. */
export class PrismaMetricsReader implements MetricsReader {
  constructor(private readonly db: Clients<AuthPrismaClient>) {}

  async summary(now: Date): Promise<AuthMetrics> {
    const day = new Date(now.getTime() - 86_400_000);
    const week = new Date(now.getTime() - 7 * 86_400_000);
    const [users, active, open] = await Promise.all([
      this.db.read.$queryRaw<Array<{ role: string; total: bigint; verified: bigint }>>`
        SELECT role::text AS role, count(*) AS total, count(email_verified_at) AS verified FROM auth.users GROUP BY role`,
      this.db.read.$queryRaw<Array<{ d1: bigint; d7: bigint }>>`
        SELECT count(DISTINCT user_id) FILTER (WHERE created_at >= ${day}::timestamptz) AS d1,
               count(DISTINCT user_id) FILTER (WHERE created_at >= ${week}::timestamptz) AS d7
          FROM auth.sessions WHERE created_at >= ${week}::timestamptz`,
      this.db.read.$queryRaw<
        Array<{ n: bigint }>
      >`SELECT count(*) AS n FROM auth.sessions WHERE ended_at IS NULL`,
    ]);
    const byRole = { student: 0, teacher: 0, director: 0 };
    let total = 0;
    let verified = 0;
    for (const r of users) {
      if (r.role in byRole) byRole[r.role as keyof typeof byRole] = Number(r.total);
      total += Number(r.total);
      verified += Number(r.verified);
    }
    return {
      users: { total, verified, byRole },
      activeUsers: { last24h: Number(active[0]?.d1 ?? 0), last7d: Number(active[0]?.d7 ?? 0) },
      openSessions: Number(open[0]?.n ?? 0),
    };
  }
}

import { vi } from 'vitest';
import type { Deps } from '../../src/application/use-cases/deps.js';
import {
  FakeAuditLog,
  FakeClock,
  FakeEmailSender,
  FakeEmailTokenRepository,
  FakeLoginThrottle,
  FakeGeoLocator,
  FakeOpaqueTokens,
  FakePasswordHasher,
  FakeRoleChangeRepository,
  FakeResendLimiter,
  FakeSessionHistoryRepository,
  FakeSessionStore,
  FakeTokenService,
  FakeUserRepository,
  FakeTeacherInvitationRepository,
  FakeCatalogTeacherCourses,
  FakeTeacherApplicationRepository,
} from './fakes/index.js';
import { FakeRoleChangeRepository as RoleChanges } from './fakes/index.js';

export function makeDeps(overrides: Partial<Deps> = {}) {
  const clock = new FakeClock();
  const users = new FakeUserRepository(clock);
  const emailTokens = new FakeEmailTokenRepository(clock);
  const emailSender = new FakeEmailSender();
  const audit = new FakeAuditLog(clock);
  const logger = { warn: vi.fn() };
  const sessions = new FakeSessionStore();
  const sessionHistory = new FakeSessionHistoryRepository();
  const geo = new FakeGeoLocator({ '203.0.113.7': 'PE' });
  const hasher = new FakePasswordHasher();
  let n = 0;
  const roleChanges = new RoleChanges(users, clock);
  const invitations = new FakeTeacherInvitationRepository(users, roleChanges);
  const catalog = new FakeCatalogTeacherCourses();
  const applications = new FakeTeacherApplicationRepository(users, roleChanges);
  const deps: Deps = {
    users,
    emailTokens,
    hasher,
    opaque: new FakeOpaqueTokens(),
    emailSender,
    audit,
    clock,
    logger,
    resendLimiter: new FakeResendLimiter(clock),
    registerLimiter: new FakeResendLimiter(clock, 20, 3600_000),
    throttle: new FakeLoginThrottle(clock),
    webBaseUrl: 'https://eis.test',
    sessions,
    sessionHistory,
    tokens: new FakeTokenService(),
    geo,
    roleChanges,
    securityEvents: audit,
    metrics: {
      summary: async () => ({
        users: { total: 0, verified: 0, byRole: { student: 0, teacher: 0, director: 0 } },
        activeUsers: { last24h: 0, last7d: 0 },
        openSessions: 0,
      }),
    },
    suspiciousWindowMs: 3600_000,
    // US3 fija el límite en 2; en US2 las pruebas no lo ejercitan.
    maxActiveSessions: 1000,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    teacherInvitations: invitations,
    teacherApplications: applications,
    invitationLimiter: new FakeResendLimiter(clock, 10, 900_000),
    catalogCourses: catalog,
    ...overrides,
  };
  return {
    deps,
    roleChanges: deps.roleChanges as FakeRoleChangeRepository,
    invitations,
    applications,
    catalog,
    clock,
    users,
    emailTokens,
    emailSender,
    audit,
    logger,
    sessions,
    sessionHistory,
    geo,
    hasher,
  };
}

export const ctx = { ip: '203.0.113.7', requestId: 'req-1' };

/** Crea una cuenta lista para iniciar sesión (contraseña con el hasher falso). */
export async function seedUser(
  s: ReturnType<typeof makeDeps>,
  opts: { email?: string; password?: string; verified?: boolean; name?: string } = {},
) {
  const password = opts.password ?? 'una-clave-larga-1';
  return s.users.create({
    name: opts.name ?? 'Ana Pérez',
    email: opts.email ?? 'ana@unsch.edu.pe',
    passwordHash: await s.hasher.hash(password),
    role: 'student',
    emailVerifiedAt: opts.verified ? s.clock.now() : null,
  });
}

/** Crea una cuenta con rol de Dirección. */
export async function seedDirectorUser(s: ReturnType<typeof makeDeps>, email = 'dir@unsch.edu.pe') {
  return s.users.create({
    name: 'Dirección',
    email,
    passwordHash: await s.hasher.hash('clave-direccion-1'),
    role: 'director',
    emailVerifiedAt: s.clock.now(),
  });
}

/** Lee los claims del token falso `jwt.<sub>.<sid>.<role>.<ev>.<name en base64url>`. */
export function claimsOf(token: string) {
  const [, sub, sid, role, ev, name] = token.split('.');
  return {
    sub,
    sid,
    role,
    ev: ev === 'true',
    name: name ? Buffer.from(name, 'base64url').toString('utf8') : undefined,
  };
}

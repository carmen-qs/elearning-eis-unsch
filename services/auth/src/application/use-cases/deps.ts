import type { AuditLog } from '../ports/audit-log.js';
import type { Clock } from '../ports/clock.js';
import type { EmailSender } from '../ports/email-sender.js';
import type { EmailTokenRepository } from '../ports/email-token-repository.js';
import type { AppLogger } from '../ports/logger.js';
import type { LoginThrottle } from '../ports/login-throttle.js';
import type { MetricsReader } from '../ports/metrics-reader.js';
import type { OpaqueTokens } from '../ports/opaque-tokens.js';
import type { GeoLocator } from '../ports/geo-locator.js';
import type { PasswordHasher } from '../ports/password-hasher.js';
import type { ResendLimiter } from '../ports/resend-limiter.js';
import type { RoleChangeRepository } from '../ports/role-change-repository.js';
import type { SecurityEventRepository } from '../ports/security-event-repository.js';
import type { SessionHistoryRepository } from '../ports/session-history-repository.js';
import type { SessionStore } from '../ports/session-store.js';
import type { TokenService } from '../ports/token-service.js';
import type { UserRepository } from '../ports/user-repository.js';
import type { CatalogTeacherCourses } from '../ports/catalog-teacher-courses.js';
import type { TeacherInvitationRepository } from '../ports/teacher-invitation-repository.js';
import type { TeacherApplicationRepository } from '../ports/teacher-application-repository.js';

/** Dependencias (puertos) de los casos de uso. Crece con cada historia. */
export interface Deps {
  users: UserRepository;
  emailTokens: EmailTokenRepository;
  hasher: PasswordHasher;
  opaque: OpaqueTokens;
  emailSender: EmailSender;
  audit: AuditLog;
  clock: Clock;
  logger: AppLogger;
  resendLimiter: ResendLimiter;
  /** Límite de registros por IP (hallazgo 6). */
  registerLimiter: ResendLimiter;
  /** Bloqueo por fuerza bruta en el inicio de sesión (FR-013). */
  throttle: LoginThrottle;
  /** URL pública de la web, sin barra final. */
  webBaseUrl: string;
  sessions: SessionStore;
  sessionHistory: SessionHistoryRepository;
  tokens: TokenService;
  geo: GeoLocator;
  roleChanges: RoleChangeRepository;
  securityEvents: SecurityEventRepository;
  /** Conteos para el panel de la Dirección (RF-21). */
  metrics: MetricsReader;
  /** Ventana (ms) para considerar sospechosos los accesos desde países distintos (US6). */
  suspiciousWindowMs: number;
  /** Máximo de sesiones activas por cuenta (US3 lo fija en 2). */
  maxActiveSessions: number;
  newId: () => string;
  /** Spec 017 (US1): postulaciones para enseñar. */
  teacherApplications: TeacherApplicationRepository;
  /** Spec 017 (US2): invitaciones de docentes. */
  teacherInvitations: TeacherInvitationRepository;
  /** Spec 017: 10 intentos cada 15 min por IP en los enlaces de invitación. */
  invitationLimiter: ResendLimiter;
  /** Spec 017 (R-05): cursos activos de un docente, para no quitarle el rol si los tiene. */
  catalogCourses: CatalogTeacherCourses;
}

export interface RequestContext {
  ip: string;
  requestId: string;
}

import type { CertificateContent } from '../../domain/certificate.js';

export interface Clock {
  now(): Date;
}
export interface AppLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export class DirectoryUnavailableError extends Error {
  constructor(what = 'El servicio') {
    super(`${what} no está disponible`);
    this.name = 'DirectoryUnavailableError';
  }
}

/** Nombre visible de la cuenta (API interna de `auth`); `null` si no existe. */
export interface UserDirectory {
  nameOf(userId: string): Promise<string | null>;
}

export interface CourseSummary {
  title: string;
  teacherName: string;
}
/** Título y docente de un curso publicado (API interna del catálogo); `null` si no existe o no está publicado. */
export interface CourseDirectory {
  get(courseId: string): Promise<CourseSummary | null>;
}

export interface RenderInput extends CertificateContent {
  verifyUrl: string;
  contentHash: string;
}
export interface PdfRenderer {
  render(input: RenderInput): Promise<Uint8Array>;
}
export interface PdfStorage {
  /** Idempotente: guardar dos veces el mismo código no falla. */
  put(code: string, bytes: Uint8Array): Promise<void>;
  get(code: string): Promise<Uint8Array | null>;
}
export interface CodeGenerator {
  next(): string;
}

export interface CertificateRecord extends CertificateContent {
  id: string;
  contentHash: string;
}

export interface DomainEvent {
  type: 'certificate.issued';
  occurredAt: string;
  requestId: string;
  payload: Record<string, unknown>;
}

export interface Tx {
  /** `inserted`, o por qué no: ya existía el par (usuario, curso) o el código chocó. */
  insert(c: CertificateRecord): Promise<'inserted' | 'user_course_exists' | 'code_taken'>;
  outbox: { add(events: DomainEvent[]): Promise<void> };
}
export interface UnitOfWork {
  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}
export interface CertificateReader {
  findByCode(code: string): Promise<CertificateRecord | null>;
  findByUserCourse(userId: string, courseId: string): Promise<CertificateRecord | null>;
  listByUser(userId: string): Promise<CertificateRecord[]>;
}

export interface EventPublisher {
  publish(event: DomainEvent): Promise<void>;
}
export interface OutboxRow {
  id: number;
  attempts: number;
  createdAt: Date;
  payload: DomainEvent;
}
export interface OutboxStore {
  claim(limit: number, leaseMs: number, now: Date): Promise<OutboxRow[]>;
  markProcessed(id: number, now: Date): Promise<void>;
  markFailed(id: number, error: string, retryAt: Date): Promise<void>;
  oldestPendingAgeMs(now: Date): Promise<number | null>;
  deleteProcessedBefore(before: Date): Promise<number>;
}

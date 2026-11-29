import type { Notification } from '../../domain/notification.js';

export interface Clock {
  now(): Date;
}
export interface AppLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}
export interface EmailSender {
  /** Lanza si el SMTP falla (el mensaje se reintenta). */
  send(email: OutgoingEmail): Promise<void>;
}

export class DirectoryUnavailableError extends Error {
  constructor(what = 'El servicio') {
    super(`${what} no está disponible`);
    this.name = 'DirectoryUnavailableError';
  }
}
/** Contacto de una cuenta (API interna de `auth`); `null` si no existe. */
export interface UserContacts {
  get(userId: string): Promise<{ name: string; email: string } | null>;
}
/** Título de un curso por su slug (API pública del catálogo); `null` si no existe. */
export interface CourseTitles {
  get(slug: string): Promise<string | null>;
}

export type ClaimResult = 'claimed' | 'duplicate';
export interface SentLog {
  /** Reclama el envío (único por clave): `duplicate` si ya se envió o lo está enviando otra instancia. */
  claim(n: Notification, now: Date): Promise<ClaimResult>;
  markSent(key: string, now: Date): Promise<void>;
  /** Libera el reclamo tras un fallo para que el reintento pueda enviarlo. */
  release(key: string): Promise<void>;
  markSkipped(key: string, now: Date): Promise<void>;
}

export interface ExpirationRow {
  enrollmentId: string;
  userId: string;
  courseId: string;
  courseSlug: string;
  expiresAt: Date;
}
export interface ExpirationStore {
  register(row: ExpirationRow): Promise<void>;
  /** Marca y devuelve las que vencen en ≤ `withinMs` y aún no se avisaron (`SKIP LOCKED`). */
  claimDue(now: Date, withinMs: number, limit: number): Promise<ExpirationRow[]>;
  /** Deshace el aviso (falló el envío): se reintenta en la siguiente pasada. */
  unclaim(enrollmentId: string): Promise<void>;
}

export interface AttemptCounter {
  /** Cuenta un fallo del mensaje y devuelve el total. */
  fail(stream: string, id: string): Promise<number>;
  clear(stream: string, id: string): Promise<void>;
}
export interface DeadLetter {
  push(entry: {
    stream: string;
    id: string;
    type: string;
    reason: string;
    attempts: number;
    failedAt: Date;
  }): Promise<void>;
}

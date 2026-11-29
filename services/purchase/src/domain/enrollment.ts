export type EnrollmentType = 'PAID' | 'FREE';

export interface AccessTerms {
  type: EnrollmentType;
  expiresAt: Date | null;
}

/** DA-003: lo pagado no vence; lo gratuito vence al cerrar la ventana. */
export function hasAccess(e: AccessTerms, now: Date): boolean {
  if (e.type === 'PAID') return true;
  return e.expiresAt !== null && now < e.expiresAt;
}

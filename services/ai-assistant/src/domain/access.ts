/** Acceso: sin vencimiento, o antes de que venza. */
export function hasAccess(expiresAt: Date | null, now: Date): boolean {
  return expiresAt === null || now < expiresAt;
}

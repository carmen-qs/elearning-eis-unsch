/** data-model.md `users.role`. */
export const ROLES = ['student', 'teacher', 'director'] as const;
export type Role = (typeof ROLES)[number];

/** El registro público crea siempre estudiantes (FR-016). */
export const DEFAULT_ROLE: Role = 'student';

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** Solo la Dirección asigna roles (FR-017). */
export function canAssignRoles(role: Role): boolean {
  return role === 'director';
}

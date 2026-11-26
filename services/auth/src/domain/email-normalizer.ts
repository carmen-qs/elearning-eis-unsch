/** data-model.md `users.email`: único y normalizado (minúsculas, sin espacios sobrantes). */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

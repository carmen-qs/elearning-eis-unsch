/** ¿Violación de unicidad (PostgreSQL 23505 / Prisma P2002)? Tolera los envoltorios del adaptador. */
export function isUniqueViolation(err: unknown, constraintHint?: string): boolean {
  const seen = new Set<unknown>();
  let e: unknown = err;
  while (e && typeof e === 'object' && !seen.has(e)) {
    seen.add(e);
    const o = e as {
      code?: unknown;
      originalCode?: unknown;
      message?: unknown;
      meta?: unknown;
      cause?: unknown;
    };
    const unique =
      o.code === 'P2002' ||
      o.code === '23505' ||
      o.originalCode === '23505' ||
      (typeof o.message === 'string' && /unique constraint|duplicate key|23505/i.test(o.message));
    if (unique) {
      if (!constraintHint) return true;
      const haystack = `${String(o.message)} ${JSON.stringify(o.meta ?? {})}`;
      if (haystack.includes(constraintHint)) return true;
    }
    e = o.cause;
  }
  return false;
}

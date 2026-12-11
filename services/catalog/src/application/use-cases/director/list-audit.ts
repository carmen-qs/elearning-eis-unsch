import type { AuditFilter } from '../../ports/course-dtos.js';
import type { DirectorDeps } from './deps.js';

/** Spec 017 (US4, FR-023): historial de cambios de cursos para la Dirección. */
export function listAudit(
  deps: DirectorDeps,
  input: AuditFilter & { cursor?: string; limit: number },
) {
  const { cursor, limit, ...filter } = input;
  return deps.reader.listAudit(filter, { limit, ...(cursor ? { cursor } : {}) });
}

import type { SubmissionStatus } from '../../../domain/submission.js';
import type { DirectorDeps } from './deps.js';

/** FR-018: bandeja de revisión; por defecto solo los pendientes, los más antiguos primero. */
export function listSubmissions(
  deps: DirectorDeps,
  input: { status?: SubmissionStatus; cursor?: string; limit: number },
) {
  return deps.reader.listSubmissions({
    status: input.status ?? 'pending',
    ...(input.cursor ? { cursor: input.cursor } : {}),
    limit: input.limit,
  });
}

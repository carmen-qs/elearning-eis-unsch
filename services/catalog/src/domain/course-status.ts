import type { CourseStatus } from './course.js';
import { DomainError } from './errors.js';

/** Spec 017 (US5, data-model.md §2.1, FR-026, FR-027, FR-041): acciones de estado, solo de la Dirección. */
export type StatusAction = 'publish' | 'coming_soon' | 'retire';

const TRANSITIONS: Record<StatusAction, Partial<Record<CourseStatus, CourseStatus>>> = {
  // FR-027: ya fue aprobado; se publica sin otra revisión.
  publish: { coming_soon: 'published' },
  coming_soon: { published: 'coming_soon' },
  // FR-041: sale del catálogo y vuelve a borrador; los compradores conservan el acceso.
  retire: { published: 'draft', coming_soon: 'draft', in_review: 'draft' },
};

const MESSAGE: Record<StatusAction, string> = {
  publish: 'Solo se publica directamente un curso «Próximamente»',
  coming_soon: 'Solo un curso publicado puede pasar a «Próximamente»',
  retire: 'Solo se retira un curso publicado, «Próximamente» o en revisión',
};

export function nextStatus(current: CourseStatus, action: StatusAction): CourseStatus {
  const to = TRANSITIONS[action][current];
  if (!to) throw new DomainError('INVALID_TRANSITION', MESSAGE[action]);
  return to;
}

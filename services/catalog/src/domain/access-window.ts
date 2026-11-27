export type AccessWindowState = 'upcoming' | 'open' | 'closed';

/**
 * Estado de la ventana de acceso de un curso gratuito (FR-008). `data-model.md`
 * `courses.access_start`, `courses.access_end`: el inicio es inclusivo y el fin exclusivo.
 */
export function accessWindowState(start: Date, end: Date, now: Date): AccessWindowState {
  if (now < start) return 'upcoming';
  if (now >= end) return 'closed';
  return 'open';
}

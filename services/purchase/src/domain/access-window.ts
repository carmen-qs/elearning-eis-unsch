export interface AccessWindow {
  start: Date;
  end: Date;
}

export type WindowState = 'upcoming' | 'open' | 'closed';

/** Abierta en [start, end): al llegar `end` el acceso ya está cerrado. */
export function windowState(w: AccessWindow, now: Date): WindowState {
  if (now < w.start) return 'upcoming';
  if (now >= w.end) return 'closed';
  return 'open';
}

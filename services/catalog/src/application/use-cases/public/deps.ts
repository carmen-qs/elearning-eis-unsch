import type { AccessWindowDto } from '../../ports/catalog-read-model.js';
import type { CatalogReadModel } from '../../ports/catalog-read-model.js';
import type { Clock } from '../../ports/clock.js';
import { accessWindowState } from '../../../domain/access-window.js';
import type { ReadThroughCache } from '../cached.js';

export interface PublicDeps {
  reads: CatalogReadModel;
  cache: ReadThroughCache;
  clock: Clock;
}

/** Añade el estado de la ventana de acceso (FR-008) calculado con el reloj del servicio. */
export function withWindowState<T extends { accessWindow: AccessWindowDto | null }>(
  course: T,
  now: Date,
): T {
  if (!course.accessWindow) return course;
  const { start, end } = course.accessWindow;
  return {
    ...course,
    accessWindow: {
      ...course.accessWindow,
      state: accessWindowState(new Date(start), new Date(end), now),
    },
  };
}

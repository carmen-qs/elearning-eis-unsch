import { describe, expect, it } from 'vitest';
import { accessWindowState } from '../../../src/domain/access-window.js';
import { presentRating } from '../../../src/domain/rating.js';

const start = new Date('2026-12-01T00:00:00Z');
const end = new Date('2026-12-31T00:00:00Z');

describe('accessWindowState (data-model.md courses.access_start, courses.access_end)', () => {
  it('antes del inicio: upcoming', () => {
    expect(accessWindowState(start, end, new Date('2026-11-30T23:59:59Z'))).toBe('upcoming');
  });
  it('en el instante de inicio y durante la ventana: open', () => {
    expect(accessWindowState(start, end, start)).toBe('open');
    expect(accessWindowState(start, end, new Date('2026-12-15T00:00:00Z'))).toBe('open');
  });
  it('en el instante de fin y después: closed', () => {
    expect(accessWindowState(start, end, end)).toBe('closed');
    expect(accessWindowState(start, end, new Date('2027-01-01T00:00:00Z'))).toBe('closed');
  });
});

describe('presentRating (data-model.md courses.rating_sum, courses.rating_count)', () => {
  it('sin reseñas el promedio es null (no 0) y el conteo 0', () => {
    expect(presentRating(0, 0)).toEqual({ average: null, count: 0 });
  });
  it('promedio con un decimal', () => {
    expect(presentRating(9, 2)).toEqual({ average: 4.5, count: 2 });
    expect(presentRating(14, 3)).toEqual({ average: 4.7, count: 3 }); // 4,666…
    expect(presentRating(13, 3)).toEqual({ average: 4.3, count: 3 }); // 4,333…
  });
  it('un promedio exacto no añade decimales', () => {
    expect(presentRating(20, 4)).toEqual({ average: 5, count: 4 });
    expect(presentRating(3, 3)).toEqual({ average: 1, count: 3 });
  });
  it('redondea al decimal más cercano (y hacia arriba en la mitad exacta)', () => {
    expect(presentRating(37, 8)).toEqual({ average: 4.6, count: 8 }); // 4,625
    expect(presentRating(93, 20)).toEqual({ average: 4.7, count: 20 }); // 4,65
  });
});

import { describe, expect, it } from 'vitest';
import {
  clampPosition,
  hasAccess,
  isCompleted,
  meetsMinimum,
  progressPct,
} from '../../../src/domain/progress.js';

describe('domain', () => {
  it('clampPosition recorta a [0, duración] y redondea hacia abajo', () => {
    expect(clampPosition(-5, 600)).toBe(0);
    expect(clampPosition(12.9, 600)).toBe(12);
    expect(clampPosition(9999, 600)).toBe(600);
    expect(() => clampPosition(Number.NaN, 600)).toThrow();
  });
  it('isCompleted desde el 90 %', () => {
    expect(isCompleted(539, 600)).toBe(false);
    expect(isCompleted(540, 600)).toBe(true);
    expect(isCompleted(600, 600)).toBe(true);
    expect(isCompleted(0, 0)).toBe(false);
  });
  it('progressPct es entero y acotado', () => {
    expect(progressPct(0, 4)).toBe(0);
    expect(progressPct(1, 3)).toBe(33);
    expect(progressPct(4, 4)).toBe(100);
    expect(progressPct(5, 4)).toBe(100);
    expect(progressPct(1, 0)).toBe(0);
  });
  it('meetsMinimum usa 100 si el curso no define porcentaje', () => {
    expect(meetsMinimum(75, 75)).toBe(true);
    expect(meetsMinimum(74, 75)).toBe(false);
    expect(meetsMinimum(99, null)).toBe(false);
    expect(meetsMinimum(100, null)).toBe(true);
  });
  it('hasAccess: sin vencimiento o antes de vencer', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    expect(hasAccess(null, now)).toBe(true);
    expect(hasAccess(new Date('2026-12-02T00:00:00Z'), now)).toBe(true);
    expect(hasAccess(now, now)).toBe(false);
  });
});

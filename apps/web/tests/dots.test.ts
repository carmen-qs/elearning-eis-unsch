import { describe, expect, it } from 'vitest';
import { createDots, dotCount, stepDots } from '../src/lib/dots';

describe('dotCount', () => {
  it('es proporcional al área', () => {
    expect(dotCount(900, 300)).toBe(30);
    expect(dotCount(1800, 300)).toBe(60);
  });
  it('tiene un tope de 90 y un mínimo de 12', () => {
    expect(dotCount(4000, 2000)).toBe(90);
    expect(dotCount(200, 100)).toBe(12);
    expect(dotCount(0, 0)).toBe(0);
  });
});

describe('stepDots', () => {
  const W = 400;
  const H = 200;
  it('mantiene los puntos dentro del área (rebotan en los bordes)', () => {
    let dots = createDots(40, W, H, () => 0.999);
    for (let i = 0; i < 500; i++) dots = stepDots(dots, 1 / 30, W, H);
    for (const d of dots) {
      expect(d.x).toBeGreaterThanOrEqual(0);
      expect(d.x).toBeLessThanOrEqual(W);
      expect(d.y).toBeGreaterThanOrEqual(0);
      expect(d.y).toBeLessThanOrEqual(H);
    }
  });
  it('es determinista con el mismo paso', () => {
    const start = createDots(10, W, H, () => 0.3);
    expect(stepDots(start, 0.05, W, H)).toEqual(stepDots(start, 0.05, W, H));
  });
  it('rebota invirtiendo la velocidad', () => {
    const [d] = stepDots([{ x: W - 1, y: 10, vx: 30, vy: 0, r: 1 }], 1, W, H);
    expect(d!.vx).toBeLessThan(0);
    expect(d!.x).toBeLessThanOrEqual(W);
  });
});

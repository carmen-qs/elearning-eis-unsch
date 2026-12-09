// Simulación del fondo de puntos del hero (spec 014, research R-007). Funciones puras: el componente solo dibuja.

export interface Dot {
  x: number;
  y: number;
  vx: number; // px por segundo
  vy: number;
  r: number;
}

const AREA_PER_DOT = 9000;
const MAX_DOTS = 90;
const MIN_DOTS = 12;
const MAX_SPEED = 14;

/** ~1 punto por cada 9 000 px², entre 12 y 90 (0 si no hay área). */
export function dotCount(width: number, height: number): number {
  const area = width * height;
  if (area <= 0) return 0;
  return Math.max(MIN_DOTS, Math.min(MAX_DOTS, Math.round(area / AREA_PER_DOT)));
}

export function createDots(
  n: number,
  width: number,
  height: number,
  rand: () => number = Math.random,
): Dot[] {
  return Array.from({ length: n }, () => ({
    x: rand() * width,
    y: rand() * height,
    vx: (rand() * 2 - 1) * MAX_SPEED,
    vy: (rand() * 2 - 1) * MAX_SPEED,
    r: 1 + rand() * 1.6,
  }));
}

/** Avanza `dt` segundos; los puntos rebotan en los bordes y nunca salen del área. */
export function stepDots(dots: Dot[], dt: number, width: number, height: number): Dot[] {
  return dots.map((d) => {
    let { x, y, vx, vy } = d;
    x += vx * dt;
    y += vy * dt;
    if (x < 0 || x > width) {
      vx = -vx;
      x = Math.min(width, Math.max(0, x));
    }
    if (y < 0 || y > height) {
      vy = -vy;
      y = Math.min(height, Math.max(0, y));
    }
    return { x, y, vx, vy, r: d.r };
  });
}

/** Segmento `[x1, y1, x2, y2]` entre dos puntos cercanos. */
export type Segment = [number, number, number, number];

/**
 * Agrupa las líneas entre puntos cercanos en `levels` niveles de opacidad (0 = más cercanos, más opacos),
 * para trazarlas con una llamada por nivel en vez de una por línea (optimización de CPU, US5).
 */
export function linkBuckets(dots: Dot[], linkDistance: number, levels: number): Segment[][] {
  const buckets: Segment[][] = Array.from({ length: levels }, () => []);
  const max2 = linkDistance * linkDistance;
  for (let i = 0; i < dots.length; i++) {
    const a = dots[i]!;
    for (let j = i + 1; j < dots.length; j++) {
      const b = dots[j]!;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= max2) continue;
      const level = Math.min(levels - 1, Math.floor((Math.sqrt(d2) / linkDistance) * levels));
      buckets[level]!.push([a.x, a.y, b.x, b.y]);
    }
  }
  return buckets;
}

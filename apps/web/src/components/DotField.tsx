'use client';

import { useEffect, useRef, useState } from 'react';
import { createDots, dotCount, linkBuckets, stepDots, type Dot } from '@/lib/dots';

const FRAME_MS = 1000 / 15; // 15 fps bastan: a ≤ 14 px/s cada paso es de ~1 px (research R-007, US5)
const LEVELS = 4; // niveles de opacidad de las líneas: 4 trazos por cuadro en vez de uno por línea
const LINK_DISTANCE = 110;
const MAX_DPR = 1.5;

/**
 * Fondo decorativo de puntos que se mueven y se unen con líneas tenues. Solo dibuja cuando la pestaña está
 * visible, el hero está en pantalla y la persona no pidió reducir el movimiento (en ese caso, un cuadro fijo).
 */
export function DotField({ className = '' }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [animating, setAnimating] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let dots: Dot[] = [];
    let width = 0;
    let height = 0;
    let raf = 0;
    let wait = 0; // espera entre cuadros (sin pedir rAF a 60 Hz: un rAF vacío ya cuesta ~5 % de CPU, US5)
    let running = false;
    let last = 0;
    let onScreen = true;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');

    function resize() {
      const rect = canvas!.getBoundingClientRect();
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      width = rect.width;
      height = rect.height;
      canvas!.width = Math.round(width * dpr);
      canvas!.height = Math.round(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = dotCount(width, height);
      if (dots.length !== n) dots = createDots(n, width, height);
      readColor();
      draw();
    }

    // Color leído una sola vez por tamaño (no en cada cuadro: getComputedStyle fuerza recalcular estilos).
    let rgb = '255,255,255';
    function readColor() {
      rgb = (getComputedStyle(canvas!).color.match(/\d+/g) ?? ['255', '255', '255'])
        .slice(0, 3)
        .join(',');
    }

    function draw() {
      ctx!.clearRect(0, 0, width, height);
      ctx!.lineWidth = 1;
      const buckets = linkBuckets(dots, LINK_DISTANCE, LEVELS);
      for (let level = 0; level < LEVELS; level++) {
        const segments = buckets[level]!;
        if (segments.length === 0) continue;
        ctx!.strokeStyle = `rgba(${rgb},${(0.18 * (1 - (level + 0.5) / LEVELS)).toFixed(3)})`;
        ctx!.beginPath();
        for (const [x1, y1, x2, y2] of segments) {
          ctx!.moveTo(x1, y1);
          ctx!.lineTo(x2, y2);
        }
        ctx!.stroke();
      }
      ctx!.fillStyle = `rgba(${rgb},0.55)`;
      ctx!.beginPath();
      for (const d of dots) {
        ctx!.moveTo(d.x + d.r, d.y);
        ctx!.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      }
      ctx!.fill();
    }

    function schedule() {
      wait = window.setTimeout(() => {
        wait = 0;
        raf = requestAnimationFrame(frame);
      }, FRAME_MS);
    }

    function frame(now: number) {
      raf = 0;
      if (!running) return;
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      dots = stepDots(dots, dt, width, height);
      draw();
      schedule();
    }

    function stop() {
      running = false;
      window.clearTimeout(wait);
      cancelAnimationFrame(raf);
      wait = 0;
      raf = 0;
    }

    function update() {
      const run = !reduced.matches && document.visibilityState === 'visible' && onScreen;
      if (run && !running) {
        running = true;
        last = 0;
        raf = requestAnimationFrame(frame);
      } else if (!run && running) {
        stop();
      }
      setAnimating(run);
    }

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const io = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? true;
      update();
    });
    io.observe(canvas);
    document.addEventListener('visibilitychange', update);
    reduced.addEventListener('change', update);
    update();

    return () => {
      stop();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', update);
      reduced.removeEventListener('change', update);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="puntos"
      data-animando={animating ? 'true' : 'false'}
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
    />
  );
}

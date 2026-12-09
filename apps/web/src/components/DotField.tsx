'use client';

import { useEffect, useRef, useState } from 'react';
import { createDots, dotCount, stepDots, type Dot } from '@/lib/dots';

const FRAME_MS = 1000 / 30; // 30 fps bastan para un movimiento lento (research R-007)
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
      draw();
    }

    function draw() {
      // color del texto sobre primario (cambia con el tema): blanco en claro, violeta muy oscuro en oscuro
      const rgb = (getComputedStyle(canvas!).color.match(/\d+/g) ?? ['255', '255', '255'])
        .slice(0, 3)
        .join(',');
      ctx!.clearRect(0, 0, width, height);
      for (let i = 0; i < dots.length; i++) {
        const a = dots[i]!;
        for (let j = i + 1; j < dots.length; j++) {
          const b = dots[j]!;
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          if (dist < LINK_DISTANCE) {
            ctx!.strokeStyle = `rgba(${rgb},${0.18 * (1 - dist / LINK_DISTANCE)})`;
            ctx!.lineWidth = 1;
            ctx!.beginPath();
            ctx!.moveTo(a.x, a.y);
            ctx!.lineTo(b.x, b.y);
            ctx!.stroke();
          }
        }
      }
      ctx!.fillStyle = `rgba(${rgb},0.55)`;
      for (const d of dots) {
        ctx!.beginPath();
        ctx!.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx!.fill();
      }
    }

    function frame(now: number) {
      raf = requestAnimationFrame(frame);
      if (now - last < FRAME_MS) return;
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      dots = stepDots(dots, dt, width, height);
      draw();
    }

    function update() {
      const run = !reduced.matches && document.visibilityState === 'visible' && onScreen;
      if (run && !raf) {
        last = 0;
        raf = requestAnimationFrame(frame);
      } else if (!run && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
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
      cancelAnimationFrame(raf);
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

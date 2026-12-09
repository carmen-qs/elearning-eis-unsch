'use client';

import { useEffect, useRef, useState } from 'react';

const INTERVAL_MS = 3200;

/**
 * Palabra destacada del hero que cambia cada pocos segundos (enmienda E-005).
 * Es decorativa: el texto accesible es la primera palabra fija (`sr-only`). Respeta el movimiento reducido
 * y se detiene con la pestaña oculta o cuando sale de la pantalla. Cada palabra nueva pasa de marfil a dorado
 * (US5: sin degradado animado, para no repintar en cada cuadro).
 */
export function RotatingWord({ words }: { words: string[] }) {
  const [index, setIndex] = useState(0);
  const [rotating, setRotating] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let timer = 0;
    let onScreen = true;
    function update() {
      window.clearInterval(timer);
      timer = 0;
      const run =
        !reduced.matches && document.visibilityState === 'visible' && onScreen && words.length > 1;
      if (run)
        timer = window.setInterval(() => setIndex((i) => (i + 1) % words.length), INTERVAL_MS);
      setRotating(run);
    }
    const io = new IntersectionObserver((entries) => {
      onScreen = entries.at(-1)?.isIntersecting ?? true; // la entrada más reciente manda
      update();
    });
    if (ref.current) io.observe(ref.current);
    update();
    document.addEventListener('visibilitychange', update);
    reduced.addEventListener('change', update);
    return () => {
      io.disconnect();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
      reduced.removeEventListener('change', update);
    };
  }, [words.length]);

  return (
    <span ref={ref}>
      <span className="sr-only">{words[0]}</span>
      <span
        aria-hidden="true"
        data-testid="palabra-rotativa"
        data-rotando={rotating ? 'true' : 'false'}
        key={index}
        className="palabra-dorada inline-block"
      >
        {words[index]}
      </span>
    </span>
  );
}

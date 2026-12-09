'use client';

import { useEffect, useState } from 'react';

const INTERVAL_MS = 2600;

/**
 * Palabra destacada del hero que cambia cada pocos segundos con un brillo dorado (enmienda E-005).
 * Es decorativa: el texto accesible es la primera palabra fija (`sr-only`). Respeta el movimiento reducido
 * y se detiene con la pestaña oculta.
 */
export function RotatingWord({ words }: { words: string[] }) {
  const [index, setIndex] = useState(0);
  const [rotating, setRotating] = useState(false);

  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let timer = 0;
    function update() {
      window.clearInterval(timer);
      timer = 0;
      const run = !reduced.matches && document.visibilityState === 'visible' && words.length > 1;
      if (run)
        timer = window.setInterval(() => setIndex((i) => (i + 1) % words.length), INTERVAL_MS);
      setRotating(run);
    }
    update();
    document.addEventListener('visibilitychange', update);
    reduced.addEventListener('change', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
      reduced.removeEventListener('change', update);
    };
  }, [words.length]);

  return (
    <>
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
    </>
  );
}

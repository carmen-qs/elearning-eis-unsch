export type Segment =
  { type: 'text'; value: string } | { type: 'cite'; label: string; seconds: number };

const CITE = /[[【](\d{1,3}):([0-5]\d)[\]】]/g;

/** Parte la respuesta del asistente en texto y citas `[mm:ss]` (clicables). */
export function splitCitations(text: string, allowed?: number[]): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  const push = (seg: Segment) => {
    const prev = out.at(-1);
    if (seg.type === 'text' && prev?.type === 'text') prev.value += seg.value;
    else out.push(seg);
  };
  for (const m of text.matchAll(CITE)) {
    const idx = m.index ?? 0;
    const seconds = Number(m[1]) * 60 + Number(m[2]);
    // Con la lista de minutos válidos del servidor, un minuto que no está en ella no se enlaza.
    if (allowed && !allowed.includes(seconds)) continue;
    if (idx > last) push({ type: 'text', value: text.slice(last, idx) });
    push({ type: 'cite', label: `${m[1]!.padStart(2, '0')}:${m[2]}`, seconds });
    last = idx + m[0].length;
  }
  if (last < text.length) push({ type: 'text', value: text.slice(last) });
  return out;
}

const NOT_COVERED = 'ese tema no se trató en esta clase';

/**
 * ¿Es la respuesta fija «Ese tema no se trató en esta clase…»? (research R-010). Debe empezar con la frase
 * (se toleran espacios y comillas al inicio); una respuesta normal que la menciona en medio no cuenta.
 */
export function isNotCoveredAnswer(text: string): boolean {
  return text
    .trimStart()
    .replace(/^["'«“]+\s*/, '')
    .toLowerCase()
    .startsWith(NOT_COVERED);
}

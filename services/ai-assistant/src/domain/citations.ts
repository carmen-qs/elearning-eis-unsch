import { formatMmSs } from './time.js';

export interface VerifiedCitation {
  startSeconds: number;
  label: string;
}

/** `[mm:ss]` (o `【mm:ss】`, que usan algunos modelos) con minutos de 1 a 3 cifras y segundos 00-59 (igual que la interfaz). */
const CITE = /[[【](\d{1,3}):([0-5]\d)[\]】]/g;

/** Segundos de las referencias `[mm:ss]` de un texto, sin duplicados y en orden de aparición. */
export function citedSeconds(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(CITE)) {
    const s = Number(m[1]) * 60 + Number(m[2]);
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * Citas que se devuelven al navegador (FR-003): solo fragmentos realmente usados cuyo inicio aparece
 * citado en la respuesta. Un minuto inventado por el modelo se descarta. Si el modelo no citó ningún
 * minuto válido, se devuelven los fragmentos usados (sin duplicados) para que la respuesta no quede
 * sin referencias; el texto ya emitido no se reescribe.
 */
export function verifiedCitations(
  answer: string,
  usedChunks: Array<{ startSeconds: number }>,
): VerifiedCitation[] {
  const starts = [...new Set(usedChunks.map((c) => c.startSeconds))];
  const cited = citedSeconds(answer).filter((s) => starts.includes(s));
  const chosen = cited.length > 0 ? cited : starts;
  return chosen.map((startSeconds) => ({ startSeconds, label: formatMmSs(startSeconds) }));
}

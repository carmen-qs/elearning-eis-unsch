export type Segment =
  { type: 'text'; value: string } | { type: 'cite'; label: string; seconds: number };

const CITE = /\[(\d{1,3}):([0-5]\d)\]/g;

/** Parte la respuesta del asistente en texto y citas `[mm:ss]` (clicables). */
export function splitCitations(text: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(CITE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push({ type: 'text', value: text.slice(last, idx) });
    out.push({
      type: 'cite',
      label: `${m[1]!.padStart(2, '0')}:${m[2]}`,
      seconds: Number(m[1]) * 60 + Number(m[2]),
    });
    last = idx + m[0].length;
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}

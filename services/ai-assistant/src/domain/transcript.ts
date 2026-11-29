export interface Cue {
  startSeconds: number;
  endSeconds: number;
  text: string;
}

export interface Chunk {
  position: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
}

const TS = /(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})/;
const ARROW = /^(\S+)\s+-->\s+(\S+)/;

function seconds(ts: string): number | null {
  const m = TS.exec(ts);
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

const stripTags = (t: string) =>
  t
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** WebVTT → cues. Ignora cabecera, NOTE/STYLE/REGION, identificadores y ajustes de posición. */
export function parseVtt(vtt: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = vtt.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => ARROW.test(l));
    if (i === -1) continue;
    const m = ARROW.exec(lines[i] as string);
    const start = seconds(m![1] as string);
    const end = seconds(m![2] as string);
    if (start === null || end === null) continue;
    const text = stripTags(lines.slice(i + 1).join(' '));
    if (text) cues.push({ startSeconds: start, endSeconds: Math.max(end, start), text });
  }
  return cues;
}

/**
 * Agrupa cues consecutivas en fragmentos de ~`targetSeconds` (conserva el inicio y el fin) con un
 * tope de caracteres para no pasar el límite de contexto del modelo de embeddings.
 */
export function chunkCues(cues: Cue[], targetSeconds = 60, maxChars = 1_200): Chunk[] {
  const chunks: Chunk[] = [];
  let cur: Cue[] = [];
  const flush = () => {
    if (cur.length === 0) return;
    chunks.push({
      position: chunks.length,
      startSeconds: Math.floor((cur[0] as Cue).startSeconds),
      endSeconds: Math.ceil((cur[cur.length - 1] as Cue).endSeconds),
      text: cur.map((c) => c.text).join(' '),
    });
    cur = [];
  };
  for (const cue of cues) {
    const length = cur.reduce((n, c) => n + c.text.length + 1, 0);
    if (cur.length > 0 && length + cue.text.length > maxChars) flush();
    cur.push(cue);
    if (cue.endSeconds - (cur[0] as Cue).startSeconds >= targetSeconds) flush();
  }
  flush();
  return chunks;
}

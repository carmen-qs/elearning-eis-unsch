import type { Cue } from './transcript.js';

/** Segmento de Whisper, relativo al inicio de su parte de audio. */
export interface Segment {
  start: number;
  end: number;
  text: string;
}
export interface PartTranscript {
  offsetSeconds: number;
  segments: Segment[];
}

/** Segmentos de varias partes → cues con tiempos absolutos del video (los minutos que cita el asistente). */
export function toAbsoluteCues(parts: PartTranscript[]): Cue[] {
  const cues: Cue[] = [];
  for (const p of [...parts].sort((a, b) => a.offsetSeconds - b.offsetSeconds)) {
    for (const s of p.segments) {
      const text = s.text.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const start = round(p.offsetSeconds + Math.max(0, s.start));
      cues.push({
        startSeconds: start,
        endSeconds: Math.max(start, round(p.offsetSeconds + s.end)),
        text,
      });
    }
  }
  return cues;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

function stamp(total: number): string {
  const ms = Math.round(total * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** WebVTT (subtítulos del reproductor y fuente del RAG). */
export function buildVtt(cues: Cue[]): string {
  if (cues.length === 0) return 'WEBVTT\n';
  const body = cues
    .map(
      (c, i) => `${i + 1}\n${stamp(c.startSeconds)} --> ${stamp(c.endSeconds)}\n${escape(c.text)}`,
    )
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}

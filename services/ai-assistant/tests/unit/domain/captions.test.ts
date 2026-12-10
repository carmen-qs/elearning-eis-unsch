import { describe, expect, it } from 'vitest';
import { afterFailure, deferUntil, MAX_ATTEMPTS } from '../../../src/domain/retry-policy.js';
import { parseVtt } from '../../../src/domain/transcript.js';
import { buildVtt, toAbsoluteCues } from '../../../src/domain/vtt.js';

describe('VTT con minutos absolutos', () => {
  it('suma el desfase de cada parte y produce WebVTT válido', () => {
    const cues = toAbsoluteCues([
      { offsetSeconds: 0, segments: [{ start: 0, end: 4.5, text: ' Hola a todos. ' }] },
      {
        offsetSeconds: 600,
        segments: [
          { start: 1.25, end: 3, text: 'Segunda parte' },
          { start: 3, end: 4, text: '   ' },
        ],
      },
      { offsetSeconds: 3_600, segments: [{ start: 2, end: 5, text: 'Una hora <y> algo' }] },
    ]);
    expect(cues).toEqual([
      { startSeconds: 0, endSeconds: 4.5, text: 'Hola a todos.' },
      { startSeconds: 601.25, endSeconds: 603, text: 'Segunda parte' },
      { startSeconds: 3_602, endSeconds: 3_605, text: 'Una hora <y> algo' },
    ]);
    const vtt = buildVtt(cues);
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);
    expect(vtt).toContain('00:10:01.250 --> 00:10:03.000');
    expect(vtt).toContain('01:00:02.000 --> 01:00:05.000');
    expect(vtt).toContain('Una hora &lt;y&gt; algo');
    // lo lee el mismo analizador que alimenta al RAG
    expect(parseVtt(vtt)).toEqual(cues);
  });

  it('sin texto → VTT sin cues', () => {
    const vtt = buildVtt(toAbsoluteCues([{ offsetSeconds: 0, segments: [] }]));
    expect(vtt).toBe('WEBVTT\n');
    expect(parseVtt(vtt)).toEqual([]);
  });
});

describe('política de reintentos', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  const wait = (a: number) => afterFailure(a, now).nextAttemptAt.getTime() - now.getTime();

  it('esperas crecientes y `failed` al sexto fallo', () => {
    expect([0, 1, 2, 3, 4].map(wait)).toEqual([60e3, 300e3, 900e3, 3_600e3, 14_400e3]);
    expect(afterFailure(4, now)).toMatchObject({ status: 'pending', attempts: 5 });
    expect(afterFailure(MAX_ATTEMPTS - 1, now)).toMatchObject({ status: 'failed', attempts: 6 });
    expect(MAX_ATTEMPTS).toBe(6);
  });

  it('un aplazamiento por cuota no suma intento', () => {
    const at = new Date(now.getTime() + 1_800e3);
    expect(deferUntil(3, at)).toEqual({ status: 'pending', attempts: 3, nextAttemptAt: at });
  });
});

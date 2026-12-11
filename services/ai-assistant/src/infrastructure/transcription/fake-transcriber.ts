import { createHash } from 'node:crypto';
import type { Transcriber, TranscriptSegment } from '../../application/ports/index.js';

/**
 * Transcriptor falso y determinista (desarrollo, pruebas y e2e sin red): tres frases por parte que el asistente falso
 * puede citar.
 */
export class FakeTranscriber implements Transcriber {
  async transcribe(
    audio: Uint8Array,
    _mime?: string,
    _language?: 'es',
  ): Promise<TranscriptSegment[]> {
    const tag = createHash('sha256').update(audio).digest('hex').slice(0, 6);
    return [
      { start: 0.5, end: 4, text: `En esta parte explicamos qué es una clave primaria (${tag}).` },
      { start: 4, end: 8, text: 'Una clave primaria identifica cada fila de una tabla.' },
      { start: 8, end: 12, text: 'Luego vemos las claves foráneas y las relaciones.' },
    ];
  }
}

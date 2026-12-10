import {
  TranscriberError,
  type Transcriber,
  type TranscriptSegment,
} from '../../application/ports/index.js';

export interface GroqWhisperOptions {
  apiKey: string;
  /** `https://api.groq.com/openai/v1` (API compatible con OpenAI). */
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Whisper en Groq: `POST /audio/transcriptions` (multipart) con `verbose_json` para tener segmentos con tiempo.
 * La llave va solo en la cabecera y nunca en los errores.
 */
export class GroqWhisperTranscriber implements Transcriber {
  private readonly f: typeof fetch;
  constructor(private readonly o: GroqWhisperOptions) {
    this.f = o.fetchImpl ?? fetch;
  }

  async transcribe(audio: Uint8Array, mime: string, language: 'es'): Promise<TranscriptSegment[]> {
    const form = new FormData();
    const ext = mime.includes('ogg') ? 'ogg' : mime.includes('webm') ? 'webm' : 'mp3';
    form.append('file', new Blob([new Uint8Array(audio)], { type: mime }), `parte.${ext}`);
    form.append('model', this.o.model);
    form.append('language', language);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    let res: Response;
    try {
      res = await this.f(`${this.o.baseUrl.replace(/\/$/, '')}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.o.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 120_000),
      });
    } catch {
      throw new TranscriberError('No se pudo conectar con el proveedor de transcripción', 0);
    }
    if (!res.ok) {
      await res.text().catch(() => ''); // el cuerpo puede repetir la llave: no se usa
      const retry = Number(res.headers.get('retry-after'));
      throw new TranscriberError(
        `El proveedor de transcripción respondió ${res.status}`,
        res.status,
        Number.isFinite(retry) && retry > 0 ? retry : undefined,
      );
    }
    const body = (await res.json().catch(() => null)) as {
      segments?: Array<{ start?: unknown; end?: unknown; text?: unknown }>;
    } | null;
    if (!body || !Array.isArray(body.segments)) {
      throw new TranscriberError('Respuesta de transcripción inválida', res.status);
    }
    return body.segments
      .filter(
        (s) =>
          typeof s.start === 'number' && typeof s.end === 'number' && typeof s.text === 'string',
      )
      .map((s) => ({ start: s.start as number, end: s.end as number, text: s.text as string }));
  }
}

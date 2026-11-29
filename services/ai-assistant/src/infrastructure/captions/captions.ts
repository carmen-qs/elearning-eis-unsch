import type { CaptionsClient } from '../../application/ports/index.js';

export class FakeCaptionsClient implements CaptionsClient {
  vtts = new Map<string, string>();
  down = false;
  async fetchVtt(videoUid: string) {
    if (this.down) throw new Error('Cloudflare no responde');
    return this.vtts.get(videoUid) ?? null;
  }
}

export interface CloudflareCaptionsOptions {
  accountId: string;
  apiToken: string;
  language: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Subtítulos de Cloudflare Stream: `GET /accounts/{id}/stream/{uid}/captions/{idioma}/vtt`. 404 = aún sin
 * subtítulos (`null`); cualquier otro fallo lanza para reintentar. Token solo por variable de entorno.
 */
export class CloudflareCaptionsClient implements CaptionsClient {
  private readonly f: typeof fetch;
  constructor(private readonly o: CloudflareCaptionsOptions) {
    this.f = o.fetchImpl ?? fetch;
  }
  async fetchVtt(videoUid: string): Promise<string | null> {
    const base = this.o.baseUrl ?? 'https://api.cloudflare.com/client/v4';
    const url = `${base}/accounts/${encodeURIComponent(this.o.accountId)}/stream/${encodeURIComponent(videoUid)}/captions/${encodeURIComponent(this.o.language)}/vtt`;
    const res = await this.f(url, {
      headers: { Authorization: `Bearer ${this.o.apiToken}` },
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 10_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Cloudflare Stream respondió ${res.status}`);
    const text = await res.text();
    return text.trim() === '' ? null : text;
  }
}

import type { LlmProvider, LlmRequest } from '../../application/ports/index.js';

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
}

/** Fallo del proveedor de IA: solo el código de estado; nunca el cuerpo ni la llave. */
export class LlmProviderError extends Error {
  constructor(readonly status: number) {
    super(`El proveedor de IA respondió ${status}`);
    this.name = 'LlmProviderError';
  }
}

/**
 * Cualquier proveedor con la API de chat compatible con OpenAI (`POST {base}/chat/completions` con
 * `stream: true`): servicios gratuitos o locales sin cambiar código. La llave viene de variables de
 * entorno y nunca se registra.
 */
export class OpenAiCompatibleProvider implements LlmProvider {
  private readonly f: typeof fetch;
  constructor(private readonly o: OpenAiCompatibleOptions) {
    this.f = o.fetchImpl ?? fetch;
  }

  async *stream(req: LlmRequest): AsyncGenerator<string> {
    const res = await this.f(`${this.o.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(this.o.apiKey ? { Authorization: `Bearer ${this.o.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.o.model,
        stream: true,
        temperature: 0.2,
        max_tokens: 600,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
      }),
      signal: req.signal,
    });
    if (!res.ok || !res.body) throw new LlmProviderError(res.status);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        let delta: string | undefined;
        try {
          delta = (JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> })
            .choices?.[0]?.delta?.content;
        } catch {
          continue; // línea no JSON (comentarios keep-alive)
        }
        if (delta) yield delta;
      }
    }
  }
}

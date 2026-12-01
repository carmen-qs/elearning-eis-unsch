import type { LlmProvider, LlmRequest } from '../../application/ports/index.js';
import { LlmProviderError } from './openai-compatible-llm.js';

/**
 * LLM falso (pruebas y desarrollo): responde con el primer fragmento recibido y su minuto, o falla
 * según `mode`. Sin red ni credenciales.
 */
export class FakeLlmProvider implements LlmProvider {
  mode: 'ok' | 'fail' | 'empty' | 'hang' | 'fail-midway' | 'rate-limit' | 'server-error' = 'ok';
  /** Pruebas: si se define, es la respuesta que se emite palabra por palabra. */
  reply: string | undefined;
  calls = 0;
  lastRequest: LlmRequest | undefined;

  async *stream(req: LlmRequest): AsyncGenerator<string> {
    this.calls++;
    this.lastRequest = req;
    if (this.mode === 'fail') throw new Error('proveedor caído');
    if (this.mode === 'rate-limit') throw new LlmProviderError(429);
    if (this.mode === 'server-error') throw new LlmProviderError(503);
    if (this.mode === 'hang') {
      await new Promise<void>((_, reject) =>
        req.signal.addEventListener('abort', () => reject(new Error('abortado')), { once: true }),
      );
    }
    if (this.mode === 'empty') return;
    const first = /\[(\d{2,}:\d{2})-[^\]]+\] ([^\n]*)/.exec(req.user);
    const answer = this.reply
      ? this.reply
      : first
        ? `Según la clase, ${first[2]?.slice(0, 120)} [${first[1]}].`
        : 'Sin contexto.';
    for (const word of answer.split(/(?<=\s)/)) {
      yield word;
      if (this.mode === 'fail-midway' && word.length > 3)
        throw new Error('corte a mitad de respuesta');
    }
  }
}

import type { EmbeddingProvider } from '../../application/ports/index.js';

export const EMBEDDING_DIMENSIONS = 384;

const STOP = new Set([
  'para',
  'como',
  'esta',
  'este',
  'esto',
  'que',
  'una',
  'uno',
  'los',
  'las',
  'del',
  'por',
  'con',
  'son',
  'sus',
  'pero',
  'más',
  'mas',
  'cual',
  'qué',
]);

const fnv = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
};

/**
 * Embeddings falsos y deterministas (pruebas y desarrollo sin descargar el modelo): bolsa de palabras
 * con hashing a 384 dimensiones y normalización L2. Textos con palabras en común quedan cerca por
 * coseno, de modo que la recuperación se puede probar de forma realista.
 */
export class FakeEmbeddingProvider implements EmbeddingProvider {
  constructor(readonly modelId: string = 'fake-fnv-384') {}

  private vec(text: string): number[] {
    const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    const words = text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .split(/[^a-z0-9ñ]+/)
      .filter((w) => w.length >= 3 && !STOP.has(w));
    for (const w of words) {
      // raíz simple: las 6 primeras letras acercan "programa", "programar", "programación"
      v[fnv(w.slice(0, 6)) % EMBEDDING_DIMENSIONS]! += 1;
    }
    const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
    return v.map((x) => x / norm);
  }
  async embedQuery(text: string) {
    return this.vec(text);
  }
  async embedPassages(texts: string[]) {
    return texts.map((t) => this.vec(t));
  }
}

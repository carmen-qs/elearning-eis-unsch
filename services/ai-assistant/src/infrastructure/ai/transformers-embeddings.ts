import type { EmbeddingProvider } from '../../application/ports/index.js';
import { EMBEDDING_DIMENSIONS } from './fake-embeddings.js';

type Extractor = (
  texts: string[],
  opts: { pooling: 'mean'; normalize: boolean },
) => Promise<{ tolist(): number[][] }>;

export interface TransformersOptions {
  model: string;
  /** Carpeta de caché del modelo (se descarga una vez; es solo caché, no estado). */
  cacheDir?: string | undefined;
}

/**
 * Embeddings locales con Transformers.js (`multilingual-e5-small`, 384 dim). Carga perezosa: el modelo
 * se descarga y se inicializa en el primer uso, no al arrancar. E5 exige los prefijos `query: ` y
 * `passage: ` (DA-P2).
 */
export class TransformersEmbeddingProvider implements EmbeddingProvider {
  private extractor: Promise<Extractor> | undefined;

  /** Incluye la cuantización: cambiarla cambia los vectores y exige re-ingestar. */
  readonly modelId: string;

  constructor(private readonly o: TransformersOptions) {
    this.modelId = `${o.model}:q8`;
  }

  private load(): Promise<Extractor> {
    this.extractor ??= (async () => {
      const mod = (await import('@huggingface/transformers')) as unknown as {
        env: { cacheDir?: string };
        pipeline: (task: string, model: string, opts?: object) => Promise<Extractor>;
      };
      if (this.o.cacheDir) mod.env.cacheDir = this.o.cacheDir;
      return mod.pipeline('feature-extraction', this.o.model, { dtype: 'q8' });
    })();
    // Si falla la carga, se vuelve a intentar en la siguiente llamada.
    this.extractor.catch(() => {
      this.extractor = undefined;
    });
    return this.extractor;
  }

  private async embed(prefix: string, texts: string[]): Promise<number[][]> {
    const extractor = await this.load();
    const out = (
      await extractor(
        texts.map((t) => `${prefix}${t}`),
        { pooling: 'mean', normalize: true },
      )
    ).tolist();
    for (const v of out) {
      if (v.length !== EMBEDDING_DIMENSIONS)
        throw new Error(
          `El modelo devolvió ${v.length} dimensiones; se esperaban ${EMBEDDING_DIMENSIONS}`,
        );
    }
    return out;
  }

  async embedQuery(text: string) {
    return (await this.embed('query: ', [text]))[0] as number[];
  }
  async embedPassages(texts: string[]) {
    return this.embed('passage: ', texts);
  }
}

// Descarga el modelo de embeddings a una carpeta durante la construcción de la imagen (spec 013, FR-014), para
// que ningún contenedor nuevo lo descargue al arrancar. Uso: node scripts/download-model.mjs <carpeta> [modelo]
import { env, pipeline } from '@huggingface/transformers';

const [dir, model = 'Xenova/multilingual-e5-small'] = process.argv.slice(2);
if (!dir) {
  console.error('Uso: node scripts/download-model.mjs <carpeta> [modelo]');
  process.exit(1);
}
env.cacheDir = dir;
const extractor = await pipeline('feature-extraction', model, { dtype: 'q8' });
const out = await extractor(['query: prueba'], { pooling: 'mean', normalize: true });
console.log(`modelo ${model} (q8) en ${dir}: ${out.tolist()[0].length} dimensiones`);

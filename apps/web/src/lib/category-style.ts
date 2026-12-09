// Color e ícono estables por categoría (spec 014, data-model.md «Estilo de categoría»).

export type CategoryTone = 'cafe' | 'oro' | 'grafito' | 'bronce';
export type CategoryIconName =
  'code' | 'database' | 'blueprint' | 'network' | 'chip' | 'chart' | 'shield' | 'spark' | 'book';

export interface CategoryStyle {
  tone: CategoryTone;
  icon: CategoryIconName;
}

const TONES: CategoryTone[] = ['cafe', 'oro', 'grafito', 'bronce'];

const ICONS: Array<[RegExp, CategoryIconName]> = [
  [/^redes/, 'network'],
  [/sistemas-operativos/, 'chip'],
  [/matematica|estadistica/, 'chart'],
  [/seguridad/, 'shield'],
  [/inteligencia-artificial|aprendizaje/, 'spark'],
];

function hashTone(slug: string): CategoryTone {
  let sum = 0;
  for (const ch of slug) sum += ch.codePointAt(0) ?? 0;
  return TONES[sum % TONES.length]!;
}

export function categoryStyle(slug: string): CategoryStyle {
  if (slug === 'programacion') return { tone: 'cafe', icon: 'code' };
  if (slug === 'bases-de-datos') return { tone: 'oro', icon: 'database' };
  if (slug.includes('arquitectura') || slug === 'ingenieria-de-software')
    return { tone: 'grafito', icon: 'blueprint' };
  const icon = ICONS.find(([re]) => re.test(slug))?.[1] ?? 'book';
  return { tone: hashTone(slug), icon };
}

/** Clases de fondo y texto por tono (tokens `--cat-*`). */
export const TONE_CLASS: Record<CategoryTone, string> = {
  cafe: 'bg-cat-cafe text-cat-cafe-ink',
  oro: 'bg-cat-oro text-cat-oro-ink',
  grafito: 'bg-cat-grafito text-cat-grafito-ink',
  bronce: 'bg-cat-bronce text-cat-bronce-ink',
};

const PHOTOS: Record<CategoryIconName, string> = {
  code: 'programacion',
  database: 'bases-de-datos',
  blueprint: 'arquitectura',
  network: 'redes',
  chip: 'sistemas',
  chart: 'datos',
  shield: 'seguridad',
  spark: 'ia',
  book: 'general',
};

/** Foto real (libre de derechos, autoalojada en `public/img/categorias/`) de cada categoría (enmienda E-004). */
export function categoryPhoto(slug: string): string {
  return `/img/categorias/${PHOTOS[categoryStyle(slug).icon]}.webp`;
}

// Color e ícono estables por categoría (spec 014, data-model.md «Estilo de categoría»).

export type CategoryTone = 'coral' | 'green' | 'amber' | 'violet';
export type CategoryIconName =
  'code' | 'database' | 'blueprint' | 'network' | 'chip' | 'chart' | 'shield' | 'spark' | 'book';

export interface CategoryStyle {
  tone: CategoryTone;
  icon: CategoryIconName;
}

const TONES: CategoryTone[] = ['coral', 'green', 'amber', 'violet'];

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
  if (slug === 'programacion') return { tone: 'coral', icon: 'code' };
  if (slug === 'bases-de-datos') return { tone: 'green', icon: 'database' };
  if (slug.includes('arquitectura') || slug === 'ingenieria-de-software')
    return { tone: 'amber', icon: 'blueprint' };
  const icon = ICONS.find(([re]) => re.test(slug))?.[1] ?? 'book';
  return { tone: hashTone(slug), icon };
}

/** Clases de fondo y texto por tono (tokens `--cat-*`). */
export const TONE_CLASS: Record<CategoryTone, string> = {
  coral: 'bg-cat-coral text-cat-coral-ink',
  green: 'bg-cat-green text-cat-green-ink',
  amber: 'bg-cat-amber text-cat-amber-ink',
  violet: 'bg-cat-violet text-cat-violet-ink',
};

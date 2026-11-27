import { randomInt } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** `data-model.md` `courses.slug` (hasta 120 caracteres): título sin tildes, minúsculas y guiones. */
export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export const randomSuffix = (length = 6, pick: (n: number) => number = randomInt): string =>
  Array.from({ length }, () => ALPHABET[pick(ALPHABET.length)]).join('');

/**
 * `slug = slugify(título) + '-' + 6 caracteres aleatorios` (research R-15). Es inmutable: las claves
 * de caché y las URLs dependen de él. Dos cursos con el mismo título quedan distintos.
 */
export function buildSlug(title: string, suffix: string): string {
  const base = slugify(title).slice(0, 100).replace(/-+$/g, '') || 'curso';
  return `${base}-${suffix}`;
}

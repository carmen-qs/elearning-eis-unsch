export interface PayerName {
  firstName: string;
  lastName?: string;
}

const MAX_PART = 50;
/** Quita caracteres de control y colapsa espacios (sin recortar la longitud). */
const normalize = (s: string) =>
  [...s]
    .filter((c) => {
      const n = c.codePointAt(0)!;
      return n > 0x1f && n !== 0x7f;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
const clip = (s: string) => normalize(s).slice(0, MAX_PART).trim();

/**
 * Parte el nombre completo del perfil en `first_name` y `last_name` para el antifraude de Culqi. Con tres
 * palabras o más, los dos últimos son los apellidos (uso habitual en Perú: «Luis Alberto Ramos Ccoicca»);
 * con dos, nombre y apellido; con una sola, solo el nombre (no se inventa un apellido). `null` si no hay
 * nada utilizable.
 */
export function splitFullName(full: string | undefined | null): PayerName | null {
  if (!full) return null;
  const words = normalize(full).split(' ').filter(Boolean);
  if (words.length === 0) return null;
  let first: string;
  let last: string | undefined;
  if (words.length === 1) {
    first = words[0]!;
  } else if (words.length === 2) {
    first = words[0]!;
    last = words[1]!;
  } else {
    first = words.slice(0, -2).join(' ');
    last = words.slice(-2).join(' ');
  }
  first = clip(first);
  last = last ? clip(last) : undefined;
  if (first.length < 2) return null;
  return last && last.length >= 2 ? { firstName: first, lastName: last } : { firstName: first };
}

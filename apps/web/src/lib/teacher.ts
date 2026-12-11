import type { Section } from './types';

/** Minutos escritos por una persona → segundos de la API (1 a 24 h). `null` si no es válido. */
export function minutesToSeconds(value: string): number | null {
  const n = Number(value.replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  const s = Math.round(n * 60);
  return s >= 1 && s <= 86_400 ? s : null;
}

export const secondsToMinutes = (s: number): string =>
  String(Math.round((s / 60) * 100) / 100).replace('.', ',');

/** Mueve un elemento una posición; devuelve una copia (nunca muta). */
export function moveItem<T>(list: readonly T[], index: number, dir: -1 | 1): T[] {
  const to = index + dir;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const out = [...list];
  const [item] = out.splice(index, 1);
  out.splice(to, 0, item as T);
  return out;
}

export interface LessonDraft {
  key: string;
  id?: string;
  title: string;
  minutes: string;
}
export interface SectionDraft {
  key: string;
  id?: string;
  title: string;
  lessons: LessonDraft[];
}

/** Temario de la API → borrador editable (con claves estables para React). */
export function toDraft(sections: Section[]): SectionDraft[] {
  return sections.map((s) => ({
    key: s.id,
    id: s.id,
    title: s.title,
    lessons: s.lessons.map((l) => ({
      key: l.id,
      id: l.id,
      title: l.title,
      minutes: secondsToMinutes(l.durationSeconds),
    })),
  }));
}

export interface SyllabusIssue {
  campo: string;
  motivo: string;
}

/** Borrador → cuerpo de `PUT /syllabus`; devuelve los problemas por campo si algo no es válido. */
export function toSyllabusInput(
  draft: SectionDraft[],
): { sections: unknown[] } | { issues: SyllabusIssue[] } {
  const issues: SyllabusIssue[] = [];
  const sections = draft.map((s, i) => {
    if (!s.title.trim())
      issues.push({ campo: `sections.${i}.title`, motivo: 'Escribe el título de la sección' });
    return {
      ...(s.id ? { id: s.id } : {}),
      title: s.title.trim(),
      lessons: s.lessons.map((l, j) => {
        if (!l.title.trim())
          issues.push({
            campo: `sections.${i}.lessons.${j}.title`,
            motivo: 'Escribe el título de la clase',
          });
        const seconds = minutesToSeconds(l.minutes);
        if (seconds === null)
          issues.push({
            campo: `sections.${i}.lessons.${j}.minutes`,
            motivo: 'Escribe la duración en minutos (mayor que 0 y hasta 1 440)',
          });
        return {
          ...(l.id ? { id: l.id } : {}),
          title: l.title.trim(),
          durationSeconds: seconds ?? 0,
        };
      }),
    };
  });
  return issues.length > 0 ? { issues } : { sections };
}

/** ISO → valor de `<input type="datetime-local">` en hora de Lima (UTC−5, sin horario de verano). */
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() - 5 * 3_600_000);
  return d.toISOString().slice(0, 16);
}

/** Valor de `<input type="datetime-local">` (hora de Lima) → ISO UTC; `null` si está vacío o es inválido. */
export function localInputToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(`${value}:00-05:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Borrador',
  in_review: 'En revisión',
  published: 'Publicado',
  rejected: 'Rechazado',
  coming_soon: 'Próximamente',
};

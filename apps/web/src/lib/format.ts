const TZ = 'America/Lima';
const dateFmt = new Intl.DateTimeFormat('es-PE', { dateStyle: 'long', timeZone: TZ });
const dateTimeFmt = new Intl.DateTimeFormat('es-PE', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: TZ,
});

/** `S/ 99.00` (céntimos → soles). `null` = curso gratuito. */
export function formatPrice(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return 'Gratis';
  return `S/ ${(cents / 100).toFixed(2)}`;
}

/** 5400 s → "1 h 30 min"; menos de una hora → "45 min"; menos de un minuto → "menos de 1 min". */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  if (s < 60) return s === 0 ? '0 min' : 'menos de 1 min';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Duración de una clase como mm:ss (la usa el temario). */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export const formatDate = (iso: string) => dateFmt.format(new Date(iso));
export const formatDateTime = (iso: string) => dateTimeFmt.format(new Date(iso));

/** Valoración con un decimal en formato español: 4.5 → "4,5"; sin reseñas → "Sin valoraciones". */
export function formatRating(r: { average: number | null; count: number }): string {
  if (r.average === null || r.count === 0) return 'Sin valoraciones';
  const avg = r.average.toFixed(1).replace('.', ',');
  return `${avg} (${r.count} ${r.count === 1 ? 'reseña' : 'reseñas'})`;
}

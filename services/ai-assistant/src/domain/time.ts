/** `mm:ss` con minutos sin tope (una clase puede pasar de 59 min): 125 s → "02:05", 3725 s → "62:05". */
export function formatMmSs(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

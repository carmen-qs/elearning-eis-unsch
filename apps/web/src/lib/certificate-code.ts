const BODY = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/;

/** `eis abcd-efgh jklm` → `EIS-ABCD-EFGH-JKLM`; `null` si no tiene la forma de un código. */
export function normalizeCertificateCode(input: string): string | null {
  const compact = input.toUpperCase().replace(/[\s-]/g, '');
  if (!compact.startsWith('EIS')) return null;
  const body = compact.slice(3);
  if (!BODY.test(body)) return null;
  return `EIS-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

/** `decodeURIComponent` que no lanza con secuencias `%` mal formadas (devuelve el texto tal cual). */
export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

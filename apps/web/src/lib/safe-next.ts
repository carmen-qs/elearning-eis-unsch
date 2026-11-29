/** Destino tras iniciar sesión: solo rutas internas (nada de `//host`, `https://…` ni `/\\host`). */
export function safeNext(value: string | null | undefined, fallback = '/'): string {
  if (!value) return fallback;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  // Caracteres de control o espacios iniciales podrían reinterpretarse como otro destino.
  if ([...value].some((c) => c.charCodeAt(0) < 0x20)) return fallback;
  try {
    const u = new URL(value, 'http://localhost');
    if (u.origin !== 'http://localhost') return fallback;
  } catch {
    return fallback;
  }
  return value;
}

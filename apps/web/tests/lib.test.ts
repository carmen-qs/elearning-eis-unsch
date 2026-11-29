import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, fieldErrors } from '../src/lib/api';
import { hasActiveFilters, parseFilters, toApiQuery, toPageQuery } from '../src/lib/catalog-query';
import { normalizeCertificateCode, safeDecode } from '../src/lib/certificate-code';
import { formatClock, formatDuration, formatPrice, formatRating } from '../src/lib/format';
import { safeNext } from '../src/lib/safe-next';

describe('format', () => {
  it('precio en soles y gratis', () => {
    expect(formatPrice(9900)).toBe('S/ 99.00');
    expect(formatPrice(5)).toBe('S/ 0.05');
    expect(formatPrice(null)).toBe('Gratis');
  });
  it('duración', () => {
    expect(formatDuration(0)).toBe('0 min');
    expect(formatDuration(30)).toBe('menos de 1 min');
    expect(formatDuration(45 * 60)).toBe('45 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(5400)).toBe('1 h 30 min');
    expect(formatClock(125)).toBe('02:05');
  });
  it('valoración en formato español', () => {
    expect(formatRating({ average: 4.5, count: 2 })).toBe('4,5 (2 reseñas)');
    expect(formatRating({ average: 5, count: 1 })).toBe('5,0 (1 reseña)');
    expect(formatRating({ average: null, count: 0 })).toBe('Sin valoraciones');
  });
});

describe('catalog-query', () => {
  it('parseFilters descarta lo inválido y respeta lo válido', () => {
    expect(parseFilters({})).toEqual({ sort: 'relevance', page: 1 });
    expect(
      parseFilters({
        q: '  sql  ',
        category: 'bases-de-datos',
        modality: 'paid',
        minPrice: '10',
        maxPrice: '50',
        minRating: '4',
        sort: 'rating',
        page: '3',
      }),
    ).toEqual({
      q: 'sql',
      category: 'bases-de-datos',
      modality: 'paid',
      minPrice: 10,
      maxPrice: 50,
      minRating: 4,
      sort: 'rating',
      page: 3,
    });
    expect(
      parseFilters({
        modality: 'x',
        minPrice: '-3',
        maxPrice: 'abc',
        minRating: '9',
        sort: 'hack',
        page: '0',
      }),
    ).toEqual({ sort: 'relevance', page: 1 });
    expect(parseFilters({ q: ['a', 'b'] })).toMatchObject({ q: 'a' });
    expect(parseFilters({ q: 'x'.repeat(300) }).q).toHaveLength(100);
  });
  it('toApiQuery convierte soles a céntimos y omite valores por defecto', () => {
    expect(toApiQuery({ sort: 'relevance', page: 1 })).toBe('pageSize=12');
    const q = new URLSearchParams(
      toApiQuery(
        { q: 'sql', minPrice: 10, maxPrice: 50, sort: 'newest', page: 2, modality: 'free_limited' },
        6,
      ),
    );
    expect(Object.fromEntries(q)).toEqual({
      q: 'sql',
      minPrice: '1000',
      maxPrice: '5000',
      sort: 'newest',
      page: '2',
      modality: 'free_limited',
      pageSize: '6',
    });
  });
  it('toPageQuery y hasActiveFilters', () => {
    expect(toPageQuery({ q: 'a b', page: 3, sort: 'rating' })).toBe('?q=a+b&sort=rating&page=3');
    expect(toPageQuery({}, 1)).toBe('');
    expect(toPageQuery({ q: 'a' }, 4)).toBe('?q=a&page=4');
    expect(hasActiveFilters({ sort: 'rating', page: 2 })).toBe(false);
    expect(hasActiveFilters({ sort: 'relevance', page: 1, minPrice: 0 })).toBe(true);
  });
});

describe('safeNext (sin redirección abierta)', () => {
  it('admite rutas internas', () => {
    expect(safeNext('/mis-cursos')).toBe('/mis-cursos');
    expect(safeNext('/cursos/x?q=1#a')).toBe('/cursos/x?q=1#a');
  });
  it.each([
    '//evil.com',
    'https://evil.com',
    '/\\evil.com',
    'javascript:alert(1)',
    '',
    'evil',
    '/\nhttp://x',
    '/%0d'.replace('%0d', '\r'),
  ])('rechaza %j', (bad) => {
    expect(safeNext(bad, '/inicio')).toBe('/inicio');
  });
  it('null y undefined usan el valor por defecto', () => {
    expect(safeNext(null)).toBe('/');
    expect(safeNext(undefined, '/x')).toBe('/x');
  });
});

describe('normalizeCertificateCode', () => {
  it('acepta variantes', () => {
    expect(normalizeCertificateCode(' eis-abcd-efgh-jklm ')).toBe('EIS-ABCD-EFGH-JKLM');
    expect(normalizeCertificateCode('EISABCDEFGHJKLM')).toBe('EIS-ABCD-EFGH-JKLM');
  });
  it.each([
    '',
    'EIS',
    'EIS-ABCD',
    'XYZ-ABCD-EFGH-JKLM',
    'EIS-ABCD-EFGH-JKL0',
    "EIS-ABCD-EFGH-JKLM'--",
  ])('rechaza %j', (bad) => {
    expect(normalizeCertificateCode(bad)).toBeNull();
  });
});

describe('safeDecode', () => {
  it('decodifica y no lanza con % mal formado', () => {
    expect(safeDecode('EIS%2DABCD')).toBe('EIS-ABCD');
    expect(safeDecode('%E0%A4%A')).toBe('%E0%A4%A');
  });
});

describe('api', () => {
  afterEach(() => vi.unstubAllGlobals());
  const res = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
  it('devuelve el cuerpo, 204 sin cuerpo y envía el token', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(res(200, { ok: 1 }))
      .mockResolvedValueOnce(res(204));
    vi.stubGlobal('fetch', f);
    expect(await api('/api/x', { token: 'abc', json: { a: 1 } })).toEqual({ ok: 1 });
    expect(f.mock.calls[0]![1].headers).toMatchObject({
      Authorization: 'Bearer abc',
      'Content-Type': 'application/json',
    });
    expect(await api('/api/y')).toBeUndefined();
  });
  it('traduce errores del servidor y Retry-After', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          res(
            429,
            { error: { code: 'ACCOUNT_LOCKED', message: 'Cuenta bloqueada' } },
            { 'retry-after': '120' },
          ),
        ),
    );
    await expect(api('/api/x')).rejects.toMatchObject({
      status: 429,
      code: 'ACCOUNT_LOCKED',
      message: 'Cuenta bloqueada',
      retryAfterSeconds: 120,
    });
  });
  it('cuerpo no JSON o sin error: mensaje genérico en español', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<html>502</html>', { status: 502 })),
    );
    await expect(api('/api/x')).rejects.toMatchObject({
      status: 502,
      code: 'UNKNOWN',
      message: expect.stringContaining('inesperado'),
    });
  });
  it('fallo de red: ApiError de red', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    const err = await api('/api/x').catch((e: unknown) => e as ApiError);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).isNetwork).toBe(true);
  });
  it('fieldErrors mapea details por campo', () => {
    const err = new ApiError('x', 400, 'VALIDATION_ERROR', [
      { campo: 'body.email', motivo: 'Correo inválido' },
      { campo: 'password', motivo: 'Muy corta' },
    ]);
    expect(fieldErrors(err)).toEqual({ email: 'Correo inválido', password: 'Muy corta' });
    expect(fieldErrors(new Error('x'))).toEqual({});
  });
});

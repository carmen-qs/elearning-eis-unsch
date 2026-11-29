import type { RequestHandler, Response } from 'express';

export interface EdgeConfig {
  maxAge: number;
  sMaxAge: number;
  swr: number;
}

type HeaderSetter = Pick<Response, 'setHeader'>;

/**
 * Cabeceras de caché de la API (ADR-015). Las rutas públicas `GET` son cacheables por el borde
 * (Cloudflare) y llevan `X-Cache` para demostrar los aciertos de la caché Redis del origen; todo lo
 * autenticado y todo error es `no-store`. `Cache-Tag` solo se emite con `CDN_PURGE_MODE=tag`.
 */
export function createCacheHeaders(opts: { edge: EdgeConfig; mode: 'url' | 'tag' }) {
  const { edge, mode } = opts;
  const xcache = (hit: boolean) => (hit ? 'HIT' : 'MISS');

  return {
    /** 200 público: `public, max-age, s-maxage, stale-while-revalidate`. */
    publicOk(res: HeaderSetter, o: { hit: boolean; tags?: string[] }): void {
      res.setHeader(
        'Cache-Control',
        `public, max-age=${edge.maxAge}, s-maxage=${edge.sMaxAge}, stale-while-revalidate=${edge.swr}`,
      );
      res.setHeader('X-Cache', xcache(o.hit));
      if (mode === 'tag' && o.tags && o.tags.length > 0)
        res.setHeader('Cache-Tag', o.tags.join(','));
    },

    /** 404 público: se cachea poco en el borde (`s-maxage=15`) y sin `stale-while-revalidate`. */
    publicMissing(res: HeaderSetter, o: { hit: boolean }): void {
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=15');
      res.setHeader('X-Cache', xcache(o.hit));
    },

    /** Rutas autenticadas: nunca en cachés compartidas. */
    noStore: ((_req, res, next) => {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Vary', 'Authorization');
      next();
    }) as RequestHandler,

    /** Valor por defecto del router público: los errores (400, 5xx) no se cachean. */
    publicDefault: ((_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      next();
    }) as RequestHandler,
  };
}

export type CacheHeaders = ReturnType<typeof createCacheHeaders>;

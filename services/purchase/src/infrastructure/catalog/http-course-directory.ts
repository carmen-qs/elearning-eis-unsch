import type { Redis } from '@eis/shared';
import {
  CourseDirectoryUnavailableError,
  type AppLogger,
  type CourseDirectory,
  type CourseInfo,
} from '../../application/ports/index.js';

interface CatalogDetail {
  id?: unknown;
  slug?: unknown;
  title?: unknown;
  modality?: unknown;
  priceCents?: unknown;
  accessWindow?: { start?: unknown; end?: unknown } | null;
  available?: unknown;
}

const CACHE_SECONDS = 30;
const MISSING_SECONDS = 10;

/**
 * Lee el detalle del curso por la API pública del catálogo (nunca por su base de datos), con una
 * copia de 30 s en Redis. El detalle público solo existe para cursos publicados.
 */
export class HttpCourseDirectory implements CourseDirectory {
  constructor(
    private readonly baseUrl: string,
    private readonly redis: Redis,
    private readonly logger: AppLogger,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
  ) {}

  async getBySlug(slug: string): Promise<CourseInfo | null> {
    const key = `purchase:course:${slug}`;
    try {
      const cached = await this.redis.get(key);
      if (cached) {
        const v = JSON.parse(cached) as { missing: true } | CourseInfoJson;
        if ('missing' in v) return null;
        return revive(v);
      }
    } catch (err) {
      this.logger.warn({ err: String(err) }, 'caché de cursos no disponible');
    }

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/courses/${encodeURIComponent(slug)}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new CourseDirectoryUnavailableError();
    }
    if (res.status === 404) {
      await this.redis
        .set(key, JSON.stringify({ missing: true }), 'EX', MISSING_SECONDS)
        .catch(() => undefined);
      return null;
    }
    if (!res.ok) throw new CourseDirectoryUnavailableError();

    const body = (await res.json().catch(() => null)) as CatalogDetail | null;
    const info = parse(body);
    if (!info) throw new CourseDirectoryUnavailableError();
    await this.redis
      .set(key, JSON.stringify(toJson(info)), 'EX', CACHE_SECONDS)
      .catch(() => undefined);
    return info;
  }
}

type CourseInfoJson = Omit<CourseInfo, 'accessWindow'> & {
  accessWindow: { start: string; end: string } | null;
};

const toJson = (c: CourseInfo): CourseInfoJson => ({
  ...c,
  accessWindow: c.accessWindow
    ? { start: c.accessWindow.start.toISOString(), end: c.accessWindow.end.toISOString() }
    : null,
});

const revive = (j: CourseInfoJson): CourseInfo => ({
  ...j,
  accessWindow: j.accessWindow
    ? { start: new Date(j.accessWindow.start), end: new Date(j.accessWindow.end) }
    : null,
});

function parse(b: CatalogDetail | null): CourseInfo | null {
  if (!b || typeof b.id !== 'string' || typeof b.slug !== 'string') return null;
  if (b.modality !== 'paid' && b.modality !== 'free_limited') return null;
  const w = b.accessWindow;
  const window =
    w && typeof w.start === 'string' && typeof w.end === 'string'
      ? { start: new Date(w.start), end: new Date(w.end) }
      : null;
  return {
    id: b.id,
    slug: b.slug,
    title: typeof b.title === 'string' ? b.title : b.slug,
    modality: b.modality,
    priceCents: typeof b.priceCents === 'number' ? b.priceCents : null,
    accessWindow: window,
    // Spec 017: un catálogo anterior no envía `available`; ahí todo detalle público está publicado.
    available: b.available !== false,
  };
}

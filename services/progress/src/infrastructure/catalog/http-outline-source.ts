import type { Redis } from '@eis/shared';
import {
  OutlineUnavailableError,
  type AppLogger,
  type CourseOutline,
  type OutlineOptions,
  type OutlineSource,
} from '../../application/ports/index.js';

const CACHE_SECONDS = 300;
/** La revisión cambia seguido (videos que terminan de validarse): copia corta. */
const REVIEW_CACHE_SECONDS = 30;
const MISSING_SECONDS = 10;
/** Con `fresh`: una copia más nueva que esto se usa igual (tope de relecturas por curso). */
const FRESH_MS = 10_000;
export const outlineKey = (courseId: string) => `progress:outline:${courseId}`;
export const reviewOutlineKey = (courseId: string) => `progress:outline:review:${courseId}`;
export const draftOutlineKey = (courseId: string) => `progress:outline:draft:${courseId}`;

/** Temario del catálogo por su API interna (token de servicio), con copia de 5 min en Redis. */
export class HttpOutlineSource implements OutlineSource {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly redis: Redis,
    private readonly logger: AppLogger,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
    private readonly nowMs: () => number = Date.now,
  ) {}

  async get(courseId: string, opts: OutlineOptions = {}): Promise<CourseOutline | null> {
    const review = opts.review === true;
    const draft = opts.draft === true;
    const key = draft
      ? draftOutlineKey(courseId)
      : review
        ? reviewOutlineKey(courseId)
        : outlineKey(courseId);
    const include = draft ? '?include=draft' : review ? '?include=unpublished' : '';
    try {
      const cached = await this.redis.get(key);
      if (cached) {
        const v = JSON.parse(cached) as ({ missing: true } | CourseOutline) & { cachedAt?: number };
        const young = this.nowMs() - (v.cachedAt ?? 0) < FRESH_MS;
        if (!opts.fresh || young) {
          if ('missing' in v) return null;
          const { cachedAt: _, ...outline } = v as CourseOutline & { cachedAt?: number };
          return outline;
        }
      }
    } catch (err) {
      this.logger.warn({ err: String(err) }, 'caché de temarios no disponible');
    }
    let res: Response;
    try {
      res = await this.fetchImpl(
        `${this.baseUrl}/internal/courses/${encodeURIComponent(courseId)}/outline${include}`,
        {
          headers: { Accept: 'application/json', 'X-Internal-Token': this.token },
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
    } catch {
      throw new OutlineUnavailableError();
    }
    if (res.status === 404) {
      await this.redis
        .set(key, JSON.stringify({ missing: true }), 'EX', MISSING_SECONDS)
        .catch(() => undefined);
      return null;
    }
    if (!res.ok) throw new OutlineUnavailableError();
    const body = (await res.json().catch(() => null)) as CourseOutline | null;
    if (!body || typeof body.courseId !== 'string' || !Array.isArray(body.lessons)) {
      throw new OutlineUnavailableError();
    }
    await this.redis
      .set(
        key,
        JSON.stringify({ ...body, cachedAt: this.nowMs() }),
        'EX',
        review || draft ? REVIEW_CACHE_SECONDS : CACHE_SECONDS,
      )
      .catch(() => undefined);
    return body;
  }
}

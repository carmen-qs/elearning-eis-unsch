import type { Redis } from '@eis/shared';
import {
  OutlineUnavailableError,
  type AppLogger,
  type CourseOutline,
  type OutlineSource,
} from '../../application/ports/index.js';

const CACHE_SECONDS = 300;
/** La revisión cambia seguido (videos que terminan de validarse): copia corta. */
const REVIEW_CACHE_SECONDS = 30;
const MISSING_SECONDS = 10;
export const outlineKey = (courseId: string) => `progress:outline:${courseId}`;
export const reviewOutlineKey = (courseId: string) => `progress:outline:review:${courseId}`;

/** Temario del catálogo por su API interna (token de servicio), con copia de 5 min en Redis. */
export class HttpOutlineSource implements OutlineSource {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly redis: Redis,
    private readonly logger: AppLogger,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
  ) {}

  async get(courseId: string, opts: { review?: boolean } = {}): Promise<CourseOutline | null> {
    const review = opts.review === true;
    const key = review ? reviewOutlineKey(courseId) : outlineKey(courseId);
    try {
      const cached = await this.redis.get(key);
      if (cached) {
        const v = JSON.parse(cached) as { missing: true } | CourseOutline;
        return 'missing' in v ? null : v;
      }
    } catch (err) {
      this.logger.warn({ err: String(err) }, 'caché de temarios no disponible');
    }
    let res: Response;
    try {
      res = await this.fetchImpl(
        `${this.baseUrl}/internal/courses/${encodeURIComponent(courseId)}/outline${review ? '?include=unpublished' : ''}`,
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
      .set(key, JSON.stringify(body), 'EX', review ? REVIEW_CACHE_SECONDS : CACHE_SECONDS)
      .catch(() => undefined);
    return body;
  }
}

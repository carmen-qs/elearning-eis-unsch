import type {
  ActiveCourse,
  CatalogTeacherCourses,
} from '../../application/ports/catalog-teacher-courses.js';
import { DomainError } from '../../domain/errors.js';

const ACTIVE = ['published', 'in_review', 'coming_soon'] as const;
const unavailable = () =>
  new DomainError(
    'CATALOG_UNAVAILABLE',
    'No se pudieron revisar los cursos del docente. Intenta de nuevo en unos minutos',
  );

/** `GET /internal/teachers/{id}/courses` del catálogo (con `X-Internal-Token`); falla cerrada. */
export class HttpCatalogTeacherCourses implements CatalogTeacherCourses {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
  ) {}

  async activeCourses(teacherId: string): Promise<ActiveCourse[]> {
    let res: Response;
    try {
      res = await this.fetchImpl(
        `${this.baseUrl}/internal/teachers/${encodeURIComponent(teacherId)}/courses?status=${ACTIVE.join(',')}`,
        {
          headers: { Accept: 'application/json', 'X-Internal-Token': this.token },
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
    } catch {
      throw unavailable();
    }
    if (!res.ok) throw unavailable();
    const b = (await res.json().catch(() => null)) as { items?: unknown } | null;
    if (!b || !Array.isArray(b.items)) throw unavailable();
    return b.items.map((i) => {
      const c = i as Partial<ActiveCourse>;
      if (typeof c.id !== 'string' || typeof c.title !== 'string') throw unavailable();
      return { id: c.id, title: c.title, status: c.status as ActiveCourse['status'] };
    });
  }
}

import type { CourseOwners } from '../../application/ports/index.js';

/**
 * Dueño de un curso por el temario interno del catálogo (token de servicio). Por defecto solo cursos publicados;
 * con `includeUnpublished` (subtítulos, spec 015) también borradores y cursos en revisión.
 */
export class HttpCourseOwners implements CourseOwners {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
    private readonly includeUnpublished = false,
  ) {}
  async teacherOf(courseId: string) {
    const res = await this.fetchImpl(
      `${this.baseUrl}/internal/courses/${encodeURIComponent(courseId)}/outline${this.includeUnpublished ? '?include=unpublished' : ''}`,
      {
        headers: { Accept: 'application/json', 'X-Internal-Token': this.token },
        signal: AbortSignal.timeout(this.timeoutMs),
      },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`El catálogo respondió ${res.status}`);
    const b = (await res.json()) as { teacherId?: unknown };
    return typeof b.teacherId === 'string' ? b.teacherId : null;
  }
}

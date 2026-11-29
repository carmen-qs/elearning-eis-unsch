import {
  DirectoryUnavailableError,
  type CourseDirectory,
  type CourseSummary,
  type UserDirectory,
} from '../../application/ports/index.js';

async function getJson(
  fetchImpl: typeof fetch,
  url: string,
  token: string,
  timeoutMs: number,
  what: string,
): Promise<unknown | null> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { Accept: 'application/json', 'X-Internal-Token': token },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new DirectoryUnavailableError(what);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new DirectoryUnavailableError(what);
  return res.json().catch(() => {
    throw new DirectoryUnavailableError(what);
  });
}

/** Nombre de la cuenta por la API interna de `auth` (solo `id` y `name`). */
export class HttpUserDirectory implements UserDirectory {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
  ) {}
  async nameOf(userId: string) {
    const body = (await getJson(
      this.fetchImpl,
      `${this.baseUrl}/internal/users/${encodeURIComponent(userId)}/profile`,
      this.token,
      this.timeoutMs,
      'El servicio de cuentas',
    )) as { name?: unknown } | null;
    return body && typeof body.name === 'string' && body.name.trim() ? body.name : null;
  }
}

/** Título y docente por el temario interno del catálogo (solo cursos publicados). */
export class HttpCourseDirectory implements CourseDirectory {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
  ) {}
  async get(courseId: string): Promise<CourseSummary | null> {
    const body = (await getJson(
      this.fetchImpl,
      `${this.baseUrl}/internal/courses/${encodeURIComponent(courseId)}/outline`,
      this.token,
      this.timeoutMs,
      'El catálogo',
    )) as { title?: unknown; teacherName?: unknown } | null;
    if (!body) return null;
    if (typeof body.title !== 'string' || typeof body.teacherName !== 'string')
      throw new DirectoryUnavailableError('El catálogo');
    return { title: body.title, teacherName: body.teacherName };
  }
}

import {
  DirectoryUnavailableError,
  type CourseTitles,
  type UserContacts,
} from '../../application/ports/index.js';

async function getJson(
  f: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  what: string,
): Promise<unknown | null> {
  let res: Response;
  try {
    res = await f(url, {
      headers: { Accept: 'application/json', ...headers },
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

/** Correo y nombre de la cuenta por la API interna de `auth` (token de servicio). */
export class HttpUserContacts implements UserContacts {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly f: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
  ) {}
  async get(userId: string) {
    const b = (await getJson(
      this.f,
      `${this.baseUrl}/internal/users/${encodeURIComponent(userId)}/contact`,
      { 'X-Internal-Token': this.token },
      this.timeoutMs,
      'El servicio de cuentas',
    )) as { name?: unknown; email?: unknown } | null;
    return b && typeof b.name === 'string' && typeof b.email === 'string'
      ? { name: b.name, email: b.email }
      : null;
  }
}

/** Título del curso por la API pública del catálogo. */
export class HttpCourseTitles implements CourseTitles {
  constructor(
    private readonly baseUrl: string,
    private readonly f: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
  ) {}
  async get(slug: string) {
    const b = (await getJson(
      this.f,
      `${this.baseUrl}/courses/${encodeURIComponent(slug)}`,
      {},
      this.timeoutMs,
      'El catálogo',
    )) as { title?: unknown } | null;
    return b && typeof b.title === 'string' ? b.title : null;
  }
}

import type {
  TeacherDirectory,
  TeacherProfile,
} from '../../application/ports/teacher-directory.js';
import { DomainError } from '../../domain/errors.js';

const ROLES = new Set(['student', 'teacher', 'director']);
const unavailable = () =>
  new DomainError(
    'SERVICE_UNAVAILABLE',
    'No se pudo consultar la cuenta del docente. Intenta de nuevo',
  );

/** Perfil interno de auth (`GET /internal/users/{id}/profile`, con `X-Internal-Token`). */
export class HttpTeacherDirectory implements TeacherDirectory {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
  ) {}

  async profile(userId: string): Promise<TeacherProfile | null> {
    let res: Response;
    try {
      res = await this.fetchImpl(
        `${this.baseUrl}/internal/users/${encodeURIComponent(userId)}/profile`,
        {
          headers: { Accept: 'application/json', 'X-Internal-Token': this.token },
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
    } catch {
      throw unavailable();
    }
    if (res.status === 404) return null;
    if (!res.ok) throw unavailable();
    const b = (await res.json().catch(() => null)) as Partial<TeacherProfile> | null;
    if (
      !b ||
      typeof b.id !== 'string' ||
      typeof b.name !== 'string' ||
      !ROLES.has(String(b.role))
    ) {
      throw unavailable();
    }
    return { id: b.id, name: b.name, role: b.role as TeacherProfile['role'] };
  }
}

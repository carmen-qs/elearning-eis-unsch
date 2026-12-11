import { DomainError } from '../domain/errors.js';
import {
  OutlineUnavailableError,
  type AccessStore,
  type CourseOutline,
  type Clock,
  type OutlineLesson,
  type OutlineSource,
  type OutlineOptions,
} from './ports/index.js';

export const unavailable = () =>
  new DomainError(
    'SERVICE_UNAVAILABLE',
    'El servicio no está disponible temporalmente. Inténtalo de nuevo en unos segundos.',
  );

export async function loadOutline(
  source: OutlineSource,
  courseId: string,
  opts: OutlineOptions = {},
): Promise<CourseOutline> {
  let outline: CourseOutline | null;
  try {
    outline = await source.get(courseId, opts);
  } catch (err) {
    if (err instanceof OutlineUnavailableError) throw unavailable();
    throw err;
  }
  if (!outline) throw new DomainError('NOT_FOUND', 'El curso no está disponible');
  return outline;
}

/**
 * Spec 017 (FR-041, R-09): estados en que quien ya tiene acceso conserva el curso aunque no esté publicado: retirado
 * (`draft`) o devuelto a «Próximamente». En revisión o rechazado nunca tuvo alumnos.
 */
const KEPT_FOR_ENROLLED = new Set(['draft', 'coming_soon']);

/**
 * Temario para quien **ya pasó** `requireAccess`: lo publicado o, si el curso salió del catálogo, lo vigente. Nunca
 * llamar sin comprobar el acceso antes.
 */
export async function loadEnrolledOutline(
  source: OutlineSource,
  courseId: string,
  opts: { fresh?: boolean } = {},
): Promise<CourseOutline> {
  try {
    return await loadOutline(source, courseId, opts);
  } catch (err) {
    if (!(err instanceof DomainError) || err.code !== 'NOT_FOUND') throw err;
  }
  const any = await loadOutline(source, courseId, { ...opts, review: true });
  if (!KEPT_FOR_ENROLLED.has(any.status ?? 'published')) {
    throw new DomainError('NOT_FOUND', 'El curso no está disponible');
  }
  return any;
}

export function findLesson(outline: CourseOutline, lessonId: string): OutlineLesson {
  const lesson = outline.lessons.find((l) => l.id === lessonId);
  if (!lesson) throw new DomainError('NOT_FOUND', 'La clase no existe en este curso');
  return lesson;
}

export async function requireAccess(
  access: AccessStore,
  clock: Clock,
  userId: string,
  courseId: string,
) {
  let ok: boolean;
  try {
    ok = await access.has(userId, courseId, clock.now());
  } catch {
    throw unavailable();
  }
  if (!ok) {
    throw new DomainError(
      'NO_ACCESS',
      'No tienes acceso a este curso. Inscríbete o renueva tu acceso para ver las clases.',
    );
  }
}

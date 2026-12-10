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

import { draftTermsIssues, resolveTerms, type CourseTerms } from '../../../domain/course.js';
import { DomainError } from '../../../domain/errors.js';
import { buildSlug } from '../../../domain/slug.js';
import type { ManagedCourseDto } from '../../ports/course-dtos.js';
import { validationError, type Actor, type RequestContext, type TeacherDeps } from './deps.js';

export interface CreateCourseInput extends RequestContext {
  actor: Actor;
  title: string;
  description?: string;
  categoryId: string;
  modality?: CourseTerms['modality'];
  priceCents?: number;
  accessStart?: Date;
  accessEnd?: Date;
  minProgressPct?: number;
}

const BLANK: CourseTerms = {
  modality: 'paid',
  priceCents: null,
  accessStart: null,
  accessEnd: null,
  minProgressPct: null,
};
const MAX_SLUG_ATTEMPTS = 4;

/** FR-010: crea el curso en borrador; el docente es el del token y puede estar incompleto. */
export async function createCourse(
  deps: TeacherDeps,
  input: CreateCourseInput,
): Promise<ManagedCourseDto> {
  const terms = resolveTerms(BLANK, {
    ...(input.modality ? { modality: input.modality } : {}),
    ...(input.priceCents !== undefined ? { priceCents: input.priceCents } : {}),
    ...(input.accessStart ? { accessStart: input.accessStart } : {}),
    ...(input.accessEnd ? { accessEnd: input.accessEnd } : {}),
    ...(input.minProgressPct !== undefined ? { minProgressPct: input.minProgressPct } : {}),
  });
  const issues = draftTermsIssues(terms);
  if (issues.length > 0) throw validationError(issues);

  for (let attempt = 1; ; attempt++) {
    const id = deps.newId();
    const slug = buildSlug(input.title, deps.newSuffix());
    try {
      await deps.uow.run(async (tx) => {
        if (!(await tx.categories.findById(input.categoryId))) {
          throw validationError([
            { campo: 'categoryId', motivo: 'La categoría indicada no existe' },
          ]);
        }
        await tx.courses.insert({
          id,
          slug,
          title: input.title,
          description: input.description ?? '',
          categoryId: input.categoryId,
          teacherId: input.actor.id,
          teacherName: input.actor.name,
          terms,
        });
        await tx.audit.record({
          courseId: id,
          actorId: input.actor.id,
          action: 'course.created',
          after: { title: input.title, slug, modality: terms.modality },
          requestId: input.requestId,
        });
      });
    } catch (err) {
      // Dos cursos pueden compartir título; solo el sufijo aleatorio podría repetirse.
      if (err instanceof DomainError && err.code === 'SLUG_TAKEN' && attempt < MAX_SLUG_ATTEMPTS)
        continue;
      throw err;
    }
    return (await deps.reader.getManaged(id))!;
  }
}

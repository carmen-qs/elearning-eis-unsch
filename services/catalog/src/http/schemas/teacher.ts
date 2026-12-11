import { z } from 'zod';
import { isValidCursor } from '../../application/cursor.js';

const date = z.iso.datetime({ offset: true }).transform((s) => new Date(s));
const title = z.string().trim().min(5).max(160);

/** Campos editables de un curso (`data-model.md` `courses.title`, `courses.description`, …). */
const courseFields = {
  title,
  description: z.string().max(5000),
  categoryId: z.uuid(),
  modality: z.enum(['paid', 'free_limited']),
  priceCents: z.number().int().min(1).max(100_000_000),
  accessStart: date,
  accessEnd: date,
  minProgressPct: z.number().int().min(1).max(100),
};

export const courseIdParams = z.object({ courseId: z.uuid() });

/** `POST /teacher/courses`. Un campo no previsto (p. ej. `status`) se rechaza. */
export const createCourseBody = z
  .object({
    title: courseFields.title,
    categoryId: courseFields.categoryId,
    description: courseFields.description.optional(),
    modality: courseFields.modality.optional(),
    priceCents: courseFields.priceCents.optional(),
    accessStart: courseFields.accessStart.optional(),
    accessEnd: courseFields.accessEnd.optional(),
    minProgressPct: courseFields.minProgressPct.optional(),
  })
  .strict();

/**
 * `PATCH /teacher/courses/{id}`. El docente no puede cambiar el estado ni el autor: cualquier campo
 * fuera de esta lista (incluido `status`) responde 400 (SC-006).
 */
export const updateCourseBody = z
  .object({
    version: z.number().int().min(1),
    title: courseFields.title.optional(),
    description: courseFields.description.optional(),
    categoryId: courseFields.categoryId.optional(),
    modality: courseFields.modality.optional(),
    priceCents: courseFields.priceCents.optional(),
    accessStart: courseFields.accessStart.optional(),
    accessEnd: courseFields.accessEnd.optional(),
    minProgressPct: courseFields.minProgressPct.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).some((k) => k !== 'version'), {
    message: 'Indica al menos un campo para modificar',
    path: ['version'],
  });

const lesson = z
  .object({
    id: z.uuid().optional(),
    title: z.string().trim().min(1).max(160),
    durationSeconds: z.number().int().min(1).max(86_400),
  })
  .strict();

const section = z
  .object({
    id: z.uuid().optional(),
    title: z.string().trim().min(1).max(160),
    lessons: z.array(lesson).max(100),
  })
  .strict();

export const syllabusBody = z
  .object({ version: z.number().int().min(1), sections: z.array(section).max(50) })
  .strict();

export const myCoursesQuery = z
  .object({
    status: z.enum(['draft', 'in_review', 'published', 'rejected', 'coming_soon']).optional(),
    cursor: z
      .string()
      .max(200)
      .refine(isValidCursor, 'El cursor de paginación no es válido')
      .optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

import { z } from 'zod';
import { MAX_COMMENT_LENGTH } from '../../domain/review.js';

export const reviewSlugParams = z.object({
  slug: z
    .string()
    .max(120, 'El identificador del curso no es válido')
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'El identificador del curso no es válido'),
});

/** `data-model.md` `reviews.rating` (entero 1–5) y `reviews.comment` (1–2 000 caracteres). */
export const reviewBody = z
  .object({
    rating: z
      .number('La valoración debe ser un número entero entre 1 y 5')
      .int('La valoración debe ser un número entero entre 1 y 5')
      .min(1, 'La valoración debe ser un número entero entre 1 y 5')
      .max(5, 'La valoración debe ser un número entero entre 1 y 5'),
    comment: z
      .string('Escribe un comentario')
      .trim()
      .min(1, 'Escribe un comentario')
      .max(MAX_COMMENT_LENGTH, 'El comentario no puede superar 2 000 caracteres'),
  })
  .strict();

export const reviewIdParams = z.object({ reviewId: z.uuid() });

/** `PUT /reviews/{id}/visibility`: el motivo es obligatorio al ocultar (lo exige el caso de uso). */
export const visibilityBody = z
  .object({
    hidden: z.boolean('Indica si la reseña debe ocultarse (true) o mostrarse (false)'),
    reason: z.string().trim().max(500, 'El motivo no puede superar 500 caracteres').optional(),
  })
  .strict();

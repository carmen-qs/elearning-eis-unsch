import { z } from 'zod';
import { isValidCursor } from '../../application/cursor.js';

export const submissionIdParams = z.object({ submissionId: z.uuid() });
export const categoryIdParams = z.object({ categoryId: z.uuid() });

/** `POST …/reject`: el motivo es obligatorio y no puede estar vacío (FR-019). */
export const rejectBody = z
  .object({
    reason: z
      .string('Indica el motivo del rechazo')
      .trim()
      .min(1, 'Indica el motivo del rechazo')
      .max(1000),
  })
  .strict();

export const inboxQuery = z
  .object({
    status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']).default('pending'),
    cursor: z
      .string()
      .max(200)
      .refine(isValidCursor, 'El cursor de paginación no es válido')
      .optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

/** `data-model.md` `categories.name` (hasta 80) y `categories.description` (hasta 300). */
export const categoryBody = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).optional(),
  })
  .strict();

/** Spec 017 (US3): docente de destino de una transferencia. */
export const transferBody = z.object({ teacherId: z.uuid('Elige un docente válido') }).strict();

/** Spec 017: listado de cursos de la Dirección. */
export const directorCoursesQuery = z
  .object({
    status: z.enum(['draft', 'in_review', 'published', 'rejected', 'coming_soon']).optional(),
    q: z.string().trim().max(120, 'La búsqueda es demasiado larga').optional(),
    cursor: z
      .string()
      .max(200)
      .refine(isValidCursor, 'El cursor de paginación no es válido')
      .optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

/** Spec 017 (US4): auditoría de cursos. El cursor es el id numérico de la última fila. */
export const auditQuery = z
  .object({
    courseId: z.uuid().optional(),
    actorId: z.uuid().optional(),
    teacherId: z.uuid().optional(),
    action: z.string().max(40).optional(),
    cursor: z
      .string()
      .regex(/^\d{1,19}$/, 'El cursor de paginación no es válido')
      .optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

/** Spec 017 (US5): cuerpo opcional al aprobar un envío. */
export const approveBody = z
  .object({ as: z.enum(['published', 'coming_soon']).optional() })
  .strict()
  .optional();

/** Spec 017 (US5): publicar, «Próximamente» o retirar (con motivo). */
export const statusBody = z
  .object({
    action: z.enum(['publish', 'coming_soon', 'retire'], 'La acción no es válida'),
    reason: z.string().max(1000, 'El motivo es demasiado largo').optional(),
  })
  .strict();

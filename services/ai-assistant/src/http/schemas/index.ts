import { z } from 'zod';
import { MAX_QUESTION_CHARS } from '../../domain/prompt.js';

export const courseParams = z.object({ courseId: z.uuid() });
export const lessonParams = z.object({ lessonId: z.uuid() });
export const courseLessonParams = z.object({ courseId: z.uuid(), lessonId: z.uuid() });
export const chatBody = z.object({ question: z.string().min(1).max(MAX_QUESTION_CHARS) }).strict();
export const ingestBody = z
  .object({ videoUid: z.string().regex(/^[A-Za-z0-9]{8,64}$/, 'Identificador de video inválido') })
  .strict();

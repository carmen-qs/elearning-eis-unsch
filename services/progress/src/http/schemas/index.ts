import { z } from 'zod';

export const heartbeatBody = z
  .object({
    courseId: z.uuid(),
    lessonId: z.uuid(),
    positionSeconds: z.number().min(0).max(86_400),
  })
  .strict();

export const playbackParams = z.object({ courseId: z.uuid(), lessonId: z.uuid() });
export const courseParams = z.object({ courseId: z.uuid() });

import { z } from 'zod';

/** Admite lo que escribe una persona; la forma se comprueba al normalizar (404 uniforme). */
export const codeParams = z.object({ code: z.string().trim().min(1).max(40) });

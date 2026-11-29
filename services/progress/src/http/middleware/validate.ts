import type { RequestHandler, Response } from 'express';
import { AppError } from '@eis/shared';
import { z, type ZodType } from 'zod';

// FR-021 / regla 6: los mensajes de validación se devuelven en español.
z.config(z.locales.es());

interface Schemas {
  params?: ZodType;
  query?: ZodType;
  body?: ZodType;
  cookies?: ZodType;
}

/** Validación Zod obligatoria en toda ruta (principio VII). Responde 400 en español. */
export function validate(schemas: Schemas): RequestHandler {
  return (req, res, next) => {
    for (const part of ['params', 'query', 'body', 'cookies'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part]);
      if (!result.success) {
        const fields = result.error.issues.map((i) => ({
          campo: [part, ...i.path].join('.'),
          motivo: i.message,
        }));
        return next(
          new AppError('Los datos enviados no son válidos', 400, 'VALIDATION_ERROR', fields),
        );
      }
      if (part === 'body') req.body = result.data;
      else if (part === 'cookies') continue;
      else res.locals[`valid_${part}`] = result.data;
    }
    next();
  };
}

/**
 * Lee `params` o `query` ya validados por `validate(...)`. Express 5 deja `req.query` sin validar,
 * así que los controladores deben leer de aquí y no de `req`. Falla de forma explícita si la ruta
 * olvidó validar esa parte (error de programación, nunca de entrada).
 */
export function validated<S extends ZodType>(
  res: Pick<Response, 'locals'>,
  part: 'params' | 'query',
  _schema: S,
): z.output<S> {
  const key = `valid_${part}`;
  if (!(key in res.locals)) {
    throw new Error(`La ruta no validó ${part}: falta validate({ ${part} })`);
  }
  return res.locals[key] as z.output<S>;
}

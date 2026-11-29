import { z } from 'zod';
import { parseCatalogQuery, parsePageParams } from '../../domain/catalog-query.js';

/** `GET /courses`: las reglas viven en el dominio; aquí solo se enlazan con los mensajes de Zod. */
export const catalogQuery = z.record(z.string(), z.unknown()).transform((raw, ctx) => {
  const parsed = parseCatalogQuery(raw);
  if (!parsed.ok) {
    for (const issue of parsed.issues) {
      ctx.addIssue({ code: 'custom', path: [issue.field], message: issue.message });
    }
    return z.NEVER;
  }
  return parsed.query;
});

export const pageQuery = z.record(z.string(), z.unknown()).transform((raw, ctx) => {
  const parsed = parsePageParams(raw);
  if (!parsed.ok) {
    for (const issue of parsed.issues) {
      ctx.addIssue({ code: 'custom', path: [issue.field], message: issue.message });
    }
    return z.NEVER;
  }
  return { page: parsed.page, pageSize: parsed.pageSize };
});

export const slugParams = z.object({
  slug: z
    .string()
    .max(120, 'El identificador del curso no es válido')
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'El identificador del curso no es válido'),
});

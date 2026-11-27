import { z } from 'zod';
import { SECURITY_EVENT_TYPES } from '../../application/ports/audit-log.js';
import { decodeCursor } from '../../infrastructure/prisma/cursor.js';
import { ROLES } from '../../domain/role.js';

export const userIdParams = z.object({
  userId: z.uuid('El identificador de la cuenta no es válido'),
});

export const changeRoleBody = z.object({
  role: z.enum(ROLES, `El rol debe ser uno de: ${ROLES.join(', ')}`),
});

const limit = z.coerce
  .number('El límite debe ser un número')
  .int('El límite debe ser un entero')
  .min(1, 'El límite mínimo es 1')
  .max(100, 'El límite máximo es 100')
  .default(20);
const cursor = z
  .string()
  .min(1)
  .max(300, 'El cursor no es válido')
  .refine((c) => decodeCursor(c) !== null, 'El cursor no es válido')
  .optional();
const date = (name: string) =>
  z.iso.datetime({ offset: true, error: `${name} debe ser una fecha ISO 8601` });

export const pageQuery = z.object({ limit, cursor });

export const securityEventsQuery = z.object({
  userId: z.uuid('userId debe ser un identificador válido').optional(),
  type: z.enum(SECURITY_EVENT_TYPES, 'El tipo de evento no es válido').optional(),
  from: date('from').pipe(z.coerce.date()).optional(),
  to: date('to').pipe(z.coerce.date()).optional(),
  limit,
  cursor,
});

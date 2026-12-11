import { z } from 'zod';
import { MAX_PASSWORD_LENGTH } from '../../domain/password-policy.js';
import { decodeCursor } from '../../infrastructure/prisma/cursor.js';

/** Spec 017 (contracts/auth-onboarding.md). La validación de fondo la hace el dominio. */
const limit = z.coerce
  .number('El límite debe ser un número')
  .int('El límite debe ser un entero')
  .min(1, 'El límite mínimo es 1')
  .max(100, 'El límite máximo es 100')
  .default(20);
const opaqueCursor = z.string().min(1).max(300, 'El cursor no es válido').optional();

export const inviteBody = z.object({
  name: z.string('El nombre es obligatorio').max(200, 'El nombre es demasiado largo'),
  email: z.string('El correo es obligatorio').max(254, 'El correo es demasiado largo'),
});

export const invitationIdParams = z.object({
  invitationId: z.uuid('El identificador de la invitación no es válido'),
});

export const invitationsQuery = z.object({
  status: z
    .enum(['pending', 'accepted', 'revoked', 'expired'], 'El estado no es válido')
    .optional(),
  limit,
  cursor: opaqueCursor.refine(
    (c) => c === undefined || decodeCursor(c) !== null,
    'El cursor no es válido',
  ),
});

export const teachersQuery = z.object({
  q: z.string().trim().max(120, 'La búsqueda es demasiado larga').optional(),
  limit,
  cursor: opaqueCursor,
});

/** Token opaco del enlace (base64url de 32 bytes). */
export const invitationTokenParams = z.object({
  token: z.string().regex(/^[\w-]{20,200}$/, 'El enlace de invitación no es válido'),
});

export const acceptBody = z.object({
  name: z.string().max(200, 'El nombre es demasiado largo').optional(),
  password: z
    .string()
    .max(MAX_PASSWORD_LENGTH * 4, 'La contraseña es demasiado larga')
    .optional(),
});

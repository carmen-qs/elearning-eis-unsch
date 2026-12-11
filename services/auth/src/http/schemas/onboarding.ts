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

/** Spec 017 (US1). Los límites de fondo están en el dominio (`validateApplication`). */
const text = (field: string, max: number) =>
  z.string(`${field} es obligatorio`).max(max * 2, `${field} es demasiado largo`);
export const applicationBody = z.object({
  specialty: text('La especialidad', 120),
  bio: text('La presentación', 2000),
  profileUrl: text('El enlace de perfil', 300),
  proposedTitle: text('El título del curso propuesto', 120),
  proposedSummary: text('El resumen del curso propuesto', 1000),
});

export const applicationIdParams = z.object({
  applicationId: z.uuid('El identificador de la solicitud no es válido'),
});

export const applicationsQuery = z.object({
  status: z
    .enum(['pending', 'approved', 'rejected', 'approved_by_invitation'], 'El estado no es válido')
    .default('pending'),
  limit,
  cursor: opaqueCursor.refine(
    (c) => c === undefined || decodeCursor(c) !== null,
    'El cursor no es válido',
  ),
});

export const rejectBody = z.object({
  reason: z.string('El motivo es obligatorio').max(1000, 'El motivo es demasiado largo'),
});

/** Spec 017 (US4): historial de incorporación. */
export const onboardingEventsQuery = z.object({
  userId: z.uuid('El identificador de la persona no es válido').optional(),
  type: z.string().max(40, 'El tipo de evento no es válido').optional(),
  limit,
  cursor: opaqueCursor.refine(
    (c) => c === undefined || decodeCursor(c) !== null,
    'El cursor no es válido',
  ),
});

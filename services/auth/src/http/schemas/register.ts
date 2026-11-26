import { z } from 'zod';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../../domain/password-policy.js';
import { MAX_NAME_LENGTH } from '../../domain/user.js';

export const emailField = z
  .string('El correo es obligatorio')
  .trim()
  .max(254, 'El correo es demasiado largo')
  .pipe(z.email('El correo no es válido'));

export const registerBody = z.object({
  name: z
    .string('El nombre es obligatorio')
    .trim()
    .min(1, 'El nombre es obligatorio')
    .max(MAX_NAME_LENGTH, `El nombre no puede superar ${MAX_NAME_LENGTH} caracteres`),
  email: emailField,
  password: z
    .string('La contraseña es obligatoria')
    .min(MIN_PASSWORD_LENGTH, `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`)
    .max(MAX_PASSWORD_LENGTH, `La contraseña no puede superar ${MAX_PASSWORD_LENGTH} caracteres`),
});

export const tokenBody = z.object({
  token: z
    .string('El token es obligatorio')
    .min(20, 'El token no es válido')
    .max(200, 'El token no es válido'),
});

export const emailBody = z.object({ email: emailField });

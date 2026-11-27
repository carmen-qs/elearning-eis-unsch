import { z } from 'zod';
import { emailField } from './register.js';

export const loginBody = z.object({
  email: emailField,
  password: z
    .string('La contraseña es obligatoria')
    .min(1, 'La contraseña es obligatoria')
    .max(128, 'La contraseña no es válida'),
  deviceName: z
    .string()
    .trim()
    .max(80, 'El nombre del dispositivo no puede superar 80 caracteres')
    .optional(),
});

/** Si falta la cookie, el caso de uso responde 401 (no 400). */
export const refreshCookies = z.object({
  refresh_token: z.string().max(300, 'La sesión no es válida').optional(),
});

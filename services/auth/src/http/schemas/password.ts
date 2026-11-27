import { z } from 'zod';
import { emailBody, registerBody, tokenBody } from './register.js';

export const forgotBody = emailBody;

/** La contraseña nueva cumple las mismas reglas que en el registro. */
export const resetBody = z.object({
  token: tokenBody.shape.token,
  password: registerBody.shape.password,
});

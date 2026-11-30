/**
 * Mensajes en español para los rechazos de Culqi, por código. Se usa el código (`decline_code`, `outcome.decline_code`,
 * `code` y `outcome.code`) y no el texto de Culqi: ese texto puede venir en otro idioma o con detalles
 * internos (`merchant_message`) que no deben llegar a la persona que paga.
 */
export const GENERIC_REJECTION =
  'Tu banco no aprobó el pago. Prueba con otra tarjeta o con Yape, o comunícate con tu banco.';

const MESSAGES: Record<string, string> = {
  insufficient_funds: 'La tarjeta no tiene fondos suficientes. Prueba con otra tarjeta o con Yape.',
  stolen_card: 'Tu banco bloqueó esta tarjeta. Comunícate con tu banco o prueba con otra.',
  lost_card: 'Tu banco bloqueó esta tarjeta. Comunícate con tu banco o prueba con otra.',
  incorrect_cvv: 'El código de seguridad (CVV) no es correcto. Revísalo e inténtalo de nuevo.',
  expired_card: 'La tarjeta está vencida. Prueba con otra tarjeta.',
  incorrect_number: 'El número de la tarjeta no es válido. Revísalo e inténtalo de nuevo.',
  fraudulent: 'Tu banco no autorizó este pago por seguridad. Comunícate con tu banco.',
  invalid_otp:
    'El código de aprobación de Yape no es válido o venció. Genera uno nuevo en tu app e inténtalo de nuevo.',
  processing_error:
    'Hubo un problema al procesar el pago. No se te cobró; inténtalo de nuevo en unos minutos.',
};

export interface CulqiErrorBody {
  decline_code?: string;
  code?: string;
  outcome?: { code?: string; type?: string; decline_code?: string };
  // Se aceptan pero nunca se muestran.
  user_message?: string;
  merchant_message?: string;
}

export function rejectionMessage(e: CulqiErrorBody): string {
  for (const code of [e.decline_code, e.outcome?.decline_code, e.code, e.outcome?.code]) {
    if (code && MESSAGES[code]) return MESSAGES[code];
  }
  return GENERIC_REJECTION;
}

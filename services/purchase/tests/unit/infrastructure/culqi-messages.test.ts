import { describe, expect, it } from 'vitest';
import {
  GENERIC_REJECTION,
  rejectionMessage,
} from '../../../src/infrastructure/gateway/culqi-messages.js';

describe('rejectionMessage', () => {
  it.each([
    ['insufficient_funds', /fondos/i],
    ['stolen_card', /reportada|bloqueada|banco/i],
    ['lost_card', /reportada|bloqueada|banco/i],
    ['incorrect_cvv', /código de seguridad|CVV/i],
    ['expired_card', /vencid/i],
    ['fraudulent', /banco/i],
    ['processing_error', /procesar|intentar/i],
  ])('%s ⇒ mensaje claro en español', (code, re) => {
    const m = rejectionMessage({ decline_code: code });
    expect(m).toMatch(re);
    expect(m).toMatch(/[áéíóúñ.]|tarjeta/i);
  });

  it('prefiere decline_code, luego code y luego outcome.code', () => {
    expect(rejectionMessage({ decline_code: 'insufficient_funds', code: 'card_declined' })).toMatch(
      /fondos/i,
    );
    expect(rejectionMessage({ code: 'expired_card' })).toMatch(/vencid/i);
    expect(rejectionMessage({ outcome: { code: 'incorrect_cvv' } })).toMatch(/seguridad|CVV/i);
    expect(rejectionMessage({ outcome: { decline_code: 'expired_card' } })).toMatch(/vencid/i);
  });

  it('un código desconocido o ausente da un mensaje genérico sin detalles internos', () => {
    for (const c of [{ decline_code: 'codigo_nuevo' }, {}, { code: 'card_declined' }]) {
      expect(rejectionMessage(c)).toBe(GENERIC_REJECTION);
    }
    expect(GENERIC_REJECTION).not.toMatch(/culqi|merchant|error_code/i);
  });

  it('nunca devuelve el texto interno (merchant_message) ni el user_message en inglés', () => {
    const m = rejectionMessage({
      decline_code: 'codigo_nuevo',
      merchant_message: 'Internal gateway failure 0x7',
      user_message: 'Card declined by issuer',
    });
    expect(m).toBe(GENERIC_REJECTION);
  });
});

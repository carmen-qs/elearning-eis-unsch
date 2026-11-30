import { ApiError } from './api';

export interface PurchaseView {
  id: string;
  status: 'PENDING' | 'PAID' | 'REJECTED' | 'EXPIRED';
  amountCents: number;
  rejectReason: string | null;
}

export type CheckoutState =
  | { phase: 'idle'; key: string }
  | { phase: 'paying'; key: string }
  | { phase: 'pending'; key: string; purchaseId: string }
  | { phase: 'verifying3ds'; key: string; purchaseId: string }
  | { phase: 'paid'; purchaseId: string }
  | { phase: 'rejected'; message: string }
  | { phase: 'already'; message: string }
  | { phase: 'error'; key: string; message: string; retryAfterSeconds?: number | undefined };

export type CheckoutEvent =
  | { type: 'submit' }
  | { type: 'success'; purchase: PurchaseView }
  | { type: 'pending'; purchase: PurchaseView }
  | { type: 'three_ds'; purchase: PurchaseView }
  | { type: 'resolved'; purchase: PurchaseView }
  | { type: 'failure'; error: unknown };

/**
 * Máquina del checkout (DA-003): la clave de idempotencia se conserva mientras no haya un resultado final (doble clic,
 * error de red, 429, 503…) y solo cambia tras un rechazo, que es un resultado final de ese intento.
 */
export function reduce(
  state: CheckoutState,
  e: CheckoutEvent,
  newKey: () => string,
): CheckoutState {
  switch (e.type) {
    case 'submit':
      if (state.phase === 'idle' || state.phase === 'error')
        return { phase: 'paying', key: state.key };
      return state; // ya está pagando: un segundo clic no cambia nada
    case 'success':
      return { phase: 'paid', purchaseId: e.purchase.id };
    case 'three_ds':
      // El banco pide autenticación: el pago sigue pendiente y no se vuelve a cobrar desde aquí.
      return state.phase === 'paying'
        ? { phase: 'verifying3ds', key: state.key, purchaseId: e.purchase.id }
        : state;
    case 'pending':
      return state.phase === 'paying' || state.phase === 'verifying3ds'
        ? { phase: 'pending', key: state.key, purchaseId: e.purchase.id }
        : state;
    case 'resolved':
      if (e.purchase.status === 'PAID') return { phase: 'paid', purchaseId: e.purchase.id };
      if (e.purchase.status === 'PENDING') return state;
      return { phase: 'rejected', message: e.purchase.rejectReason ?? 'El pago no se completó.' };
    case 'failure': {
      const err = e.error;
      if (err instanceof ApiError) {
        if (err.code === 'PAYMENT_REJECTED') return { phase: 'rejected', message: err.message };
        if (err.code === 'ALREADY_ENROLLED') return { phase: 'already', message: err.message };
        // Un error sin resultado de cobro conserva la clave: reintentar es seguro.
        const key =
          state.phase === 'paying' ||
          state.phase === 'verifying3ds' ||
          state.phase === 'idle' ||
          state.phase === 'error'
            ? state.key
            : newKey();
        return {
          phase: 'error',
          key,
          message: err.message,
          retryAfterSeconds: err.retryAfterSeconds,
        };
      }
      return {
        phase: 'error',
        key: 'key' in state ? state.key : newKey(),
        message: 'Ocurrió un error inesperado. Inténtalo de nuevo.',
      };
    }
  }
}

/** Tras un rechazo, el siguiente intento usa otra clave. */
export const retryAfterRejection = (newKey: () => string): CheckoutState => ({
  phase: 'idle',
  key: newKey(),
});

export const TEST_CARDS = [
  { number: '4111 1111 1111 1111', token: 'tok_ok', label: 'Aprobada' },
  {
    number: '4000 0000 0000 0002',
    token: 'tok_declined',
    label: 'Rechazada (fondos insuficientes)',
  },
  {
    number: '4000 0000 0000 0036',
    token: 'tok_timeout',
    label: 'La pasarela no responde (queda pendiente)',
  },
] as const;

/** Número de tarjeta de prueba → token de la pasarela de integración; `null` si no es una tarjeta de prueba. */
export function testCardToken(number: string): string | null {
  const digits = number.replace(/\s/g, '');
  return TEST_CARDS.find((c) => c.number.replace(/\s/g, '') === digits)?.token ?? null;
}

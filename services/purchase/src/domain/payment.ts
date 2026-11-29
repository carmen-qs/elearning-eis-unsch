export type PaymentStatus = 'PENDING' | 'PAID' | 'REJECTED' | 'EXPIRED';

export const isTerminal = (s: PaymentStatus) => s !== 'PENDING';

/** Solo un pago pendiente puede resolverse; los demás estados son finales. */
export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  return from === 'PENDING' && to !== 'PENDING';
}

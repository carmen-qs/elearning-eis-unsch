export interface Discounted {
  amountCents: number;
  discountCents: number;
}

/** Precio final con un descuento porcentual entero (0–100). Redondea el importe final al céntimo. */
export function applyDiscount(originalCents: number, pct: number): Discounted {
  if (!Number.isInteger(originalCents) || originalCents < 0) {
    throw new RangeError('El precio debe ser un entero de céntimos no negativo');
  }
  if (!Number.isInteger(pct) || pct < 0 || pct > 100) {
    throw new RangeError('El porcentaje debe estar entre 0 y 100');
  }
  const amountCents = Math.round((originalCents * (100 - pct)) / 100);
  return { amountCents, discountCents: originalCents - amountCents };
}

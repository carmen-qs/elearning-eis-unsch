/**
 * Interruptor de circuito: tras `threshold` fallos seguidos se abre `openMs`; abierto rechaza de
 * inmediato (sin esperar al proveedor). Pasado el tiempo deja pasar una sola llamada de prueba.
 * Estado por instancia: cada instancia aprende por su cuenta, sin estado compartido.
 */
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;
  private probing = false;

  constructor(
    private readonly threshold: number,
    private readonly openMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** `true` si la llamada puede intentarse. */
  allow(): boolean {
    if (this.now() < this.openUntil) return false;
    if (this.openUntil > 0) {
      // semiabierto: una sola llamada de prueba
      if (this.probing) return false;
      this.probing = true;
    }
    return true;
  }

  success() {
    this.failures = 0;
    this.openUntil = 0;
    this.probing = false;
  }

  failure() {
    this.probing = false;
    this.failures++;
    if (this.failures >= this.threshold) this.openUntil = this.now() + this.openMs;
  }

  get isOpen() {
    return this.now() < this.openUntil;
  }
}

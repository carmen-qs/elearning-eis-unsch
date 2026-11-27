export interface ThrottleKey {
  ip: string;
  /** SHA-256 del correo normalizado (también para cuentas inexistentes). */
  accountKey: string;
}

export type ThrottleStatus = { blocked: false } | { blocked: true; retryAfterSeconds: number };

export interface LoginThrottle {
  check(key: ThrottleKey): Promise<ThrottleStatus>;
  /** Cuenta un fallo; devuelve si este fallo provocó un bloqueo. */
  recordFailure(key: ThrottleKey): Promise<ThrottleStatus>;
  /** Un inicio correcto reinicia solo el contador de la cuenta, no el de la IP. */
  recordSuccess(key: ThrottleKey): Promise<void>;
}

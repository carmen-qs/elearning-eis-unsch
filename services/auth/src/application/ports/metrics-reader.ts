export interface AuthMetrics {
  users: {
    total: number;
    verified: number;
    byRole: { student: number; teacher: number; director: number };
  };
  /** Cuentas distintas con una sesión iniciada en la ventana (RF-21: usuarios activos). */
  activeUsers: { last24h: number; last7d: number };
  /** Sesiones abiertas ahora mismo. */
  openSessions: number;
}

export interface MetricsReader {
  summary(now: Date): Promise<AuthMetrics>;
}

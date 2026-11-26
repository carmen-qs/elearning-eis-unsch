export interface ActiveSession {
  sid: string;
  userId: string;
  ip: string;
  country: string | null;
  device: string;
  createdAt: Date;
  refreshHash: string;
  suspicious: boolean;
}

/** `grace`: reutilización dentro de la ventana de gracia; se emite acceso sin rotar. */
export type RefreshResult = 'ok' | 'grace' | 'reused' | 'missing';

/** Sesiones activas (Redis). Ver contracts/redis-and-events.md. */
export interface SessionStore {
  /** Crea la sesión de forma atómica; expulsa las más antiguas hasta quedar en `maxActive`. */
  create(session: ActiveSession, maxActive: number): Promise<{ evicted: ActiveSession[] }>;
  exists(userId: string, sid: string): Promise<boolean>;
  get(userId: string, sid: string): Promise<ActiveSession | null>;
  listActive(userId: string): Promise<ActiveSession[]>;
  revoke(userId: string, sid: string): Promise<boolean>;
  revokeAll(userId: string): Promise<string[]>;
  /** Rota el refresh; si `currentHash` coincide con el hash previo, es reutilización. */
  rotateRefresh(
    userId: string,
    sid: string,
    currentHash: string,
    newHash: string,
    now: Date,
  ): Promise<RefreshResult>;
  markSuspicious(userId: string, sid: string): Promise<void>;
}

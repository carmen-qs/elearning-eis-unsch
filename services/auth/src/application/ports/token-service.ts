import type { Role } from '../../domain/role.js';

export interface AccessClaims {
  sub: string;
  sid: string;
  role: Role;
  /** Correo verificado. */
  ev: boolean;
}

export interface Jwks {
  keys: Array<Record<string, unknown>>;
}

export interface TokenService {
  signAccess(claims: AccessClaims): Promise<{ token: string; expiresIn: number }>;
  jwks(): Promise<Jwks>;
  /** Token opaco aleatorio (refresh, verificación, recuperación) y su hash SHA-256. */
  generateOpaqueToken(): { token: string; hash: string };
  hashToken(token: string): string;
}

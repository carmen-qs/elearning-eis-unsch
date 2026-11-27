import type { Role } from '../../domain/role.js';

export interface AccessClaims {
  sub: string;
  sid: string;
  role: Role;
  /** Correo verificado. */
  ev: boolean;
  /** Nombre de la cuenta; otros servicios lo copian (p. ej. docente y autor de reseñas). */
  name: string;
}

export interface Jwks {
  keys: Array<Record<string, unknown>>;
}

export interface TokenService {
  signAccess(claims: AccessClaims): Promise<{ token: string; expiresIn: number }>;
  jwks(): Promise<Jwks>;
}

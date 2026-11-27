import type { UserRecord } from '../application/ports/user-repository.js';

/** Representación pública de la cuenta (schema `User` de openapi.yaml): nunca incluye el hash. */
export function toPublicUser(u: UserRecord) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    emailVerified: u.emailVerifiedAt !== null,
    createdAt: u.createdAt.toISOString(),
  };
}

export interface Ctx {
  ip: string;
  requestId: string;
}

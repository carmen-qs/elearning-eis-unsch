import type { Role } from '../../domain/role.js';

export interface UserRecord {
  id: string;
  name: string;
  email: string; // normalizado
  passwordHash: string;
  role: Role;
  emailVerifiedAt: Date | null;
  createdAt: Date;
}

export interface NewUser {
  name: string;
  email: string; // ya normalizado
  passwordHash: string;
  role: Role;
  emailVerifiedAt?: Date | null;
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
  /** Lanza DomainError `EMAIL_IN_USE` si el correo ya existe. */
  create(user: NewUser): Promise<UserRecord>;
  markEmailVerified(id: string, at: Date): Promise<void>;
  updatePassword(id: string, passwordHash: string): Promise<void>;
  updateRole(id: string, role: Role): Promise<UserRecord>;
  hasDirector(): Promise<boolean>;
}

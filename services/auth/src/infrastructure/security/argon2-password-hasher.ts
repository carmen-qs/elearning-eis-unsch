import argon2 from 'argon2';
import type { PasswordHasher } from '../../application/ports/password-hasher.js';

export interface Argon2Options {
  memoryKib: number;
  timeCost: number;
  parallelism: number;
}

/** argon2id con los parámetros mínimos de OWASP por defecto (principio VII). */
export class Argon2PasswordHasher implements PasswordHasher {
  constructor(private readonly opts: Argon2Options) {}

  hash(password: string): Promise<string> {
    return argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: this.opts.memoryKib,
      timeCost: this.opts.timeCost,
      parallelism: this.opts.parallelism,
    });
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false; // hash corrupto o con formato desconocido
    }
  }
}

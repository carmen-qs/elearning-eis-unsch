import argon2 from 'argon2';
import type { PasswordHasher } from '../../application/ports/password-hasher.js';
import { BoundedQueue } from './bounded-queue.js';

export interface Argon2Options {
  memoryKib: number;
  timeCost: number;
  parallelism: number;
  /** Tareas de hash simultáneas; el resto espera en cola. */
  maxConcurrency: number;
  /** Tareas en espera; si se supera, SERVICE_BUSY. */
  maxQueue: number;
}

/** argon2id con los parámetros mínimos de OWASP por defecto (principio VII), con cola acotada. */
export class Argon2PasswordHasher implements PasswordHasher {
  private readonly queue: BoundedQueue;

  constructor(private readonly opts: Argon2Options) {
    this.queue = new BoundedQueue(opts.maxConcurrency, opts.maxQueue);
  }

  hash(password: string): Promise<string> {
    return this.queue.run(() =>
      argon2.hash(password, {
        type: argon2.argon2id,
        memoryCost: this.opts.memoryKib,
        timeCost: this.opts.timeCost,
        parallelism: this.opts.parallelism,
      }),
    );
  }

  verify(hash: string, password: string): Promise<boolean> {
    return this.queue.run(async () => {
      try {
        return await argon2.verify(hash, password);
      } catch {
        return false; // hash corrupto o con formato desconocido
      }
    });
  }
}

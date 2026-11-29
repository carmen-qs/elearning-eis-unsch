import { randomInt } from 'node:crypto';
import type { CodeGenerator } from '../../application/ports/index.js';
import { formatCode } from '../../domain/certificate.js';

/** Código con generador criptográfico (`randomInt` sin sesgo). */
export class RandomCodeGenerator implements CodeGenerator {
  next(): string {
    return formatCode(Array.from({ length: 12 }, () => randomInt(32)));
  }
}

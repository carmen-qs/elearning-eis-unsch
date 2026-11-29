import { createHash } from 'node:crypto';
import { canonicalContent, type CertificateContent } from '../domain/certificate.js';

export const contentHashOf = (c: CertificateContent) =>
  createHash('sha256').update(canonicalContent(c)).digest('hex');

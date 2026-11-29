import { normalizeCode } from '../../domain/certificate.js';
import { DomainError } from '../../domain/errors.js';
import { contentHashOf } from '../content-hash.js';
import type { CertificateReader, CertificateRecord, PdfStorage } from '../ports/index.js';

const NOT_FOUND = () =>
  new DomainError('NOT_FOUND', 'No se encontró un certificado con ese código');

/** RF-19: verificación pública. Un código mal formado y uno inexistente responden igual. */
export class VerifyCertificateUseCase {
  constructor(private readonly d: { reader: CertificateReader }) {}

  async execute(rawCode: string) {
    const code = normalizeCode(rawCode);
    if (!code) throw NOT_FOUND();
    const c = await this.d.reader.findByCode(code);
    if (!c) throw NOT_FOUND();
    return {
      // Se recalcula el hash: si alguien alteró los datos guardados, deja de ser válido (DA-006).
      valid: contentHashOf(c) === c.contentHash,
      code: c.code,
      studentName: c.userName,
      courseTitle: c.courseTitle,
      teacherName: c.teacherName,
      completedAt: c.completedAt.toISOString(),
      issuedAt: c.issuedAt.toISOString(),
      contentHash: c.contentHash,
    };
  }
}

const view = (c: CertificateRecord) => ({
  code: c.code,
  courseId: c.courseId,
  courseTitle: c.courseTitle,
  teacherName: c.teacherName,
  completedAt: c.completedAt.toISOString(),
  issuedAt: c.issuedAt.toISOString(),
});

export class ListMyCertificatesUseCase {
  constructor(private readonly d: { reader: CertificateReader }) {}
  async execute(userId: string) {
    return { items: (await this.d.reader.listByUser(userId)).map(view) };
  }
}

/** Solo el dueño descarga el PDF; para cualquier otra persona el certificado "no existe". */
export class DownloadCertificateUseCase {
  constructor(private readonly d: { reader: CertificateReader; storage: PdfStorage }) {}
  async execute(userId: string, rawCode: string) {
    const code = normalizeCode(rawCode);
    if (!code) throw NOT_FOUND();
    const c = await this.d.reader.findByCode(code);
    if (!c || c.userId !== userId) throw NOT_FOUND();
    const pdf = await this.d.storage.get(c.code);
    if (!pdf) throw NOT_FOUND();
    return { code: c.code, pdf };
  }
}

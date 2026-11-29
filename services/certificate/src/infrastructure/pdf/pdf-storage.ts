import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PdfStorage } from '../../application/ports/index.js';
import type { CertificatePrismaClient } from '../prisma/client.js';

/** Predeterminado: el PDF vive en PostgreSQL (sin estado en la instancia). */
export class DatabasePdfStorage implements PdfStorage {
  constructor(private readonly db: CertificatePrismaClient) {}
  async put(code: string, bytes: Uint8Array) {
    await this.db.certificatePdf.createMany({
      data: [{ code, data: Buffer.from(bytes), sizeBytes: bytes.byteLength }],
      skipDuplicates: true,
    });
  }
  async get(code: string) {
    const r = await this.db.certificatePdf.findUnique({ where: { code } });
    return r ? new Uint8Array(r.data) : null;
  }
}

/** Solo desarrollo (DA-004): no sirve con varias instancias. La configuración lo rechaza en producción. */
export class DiskPdfStorage implements PdfStorage {
  constructor(private readonly dir: string) {}
  private path(code: string) {
    if (!/^EIS-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code)) throw new Error('Código inválido');
    return join(this.dir, `${code}.pdf`);
  }
  async put(code: string, bytes: Uint8Array) {
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.path(code), bytes, { flag: 'wx' }).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'EEXIST') throw e;
    });
  }
  async get(code: string) {
    try {
      return new Uint8Array(await readFile(this.path(code)));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }
}

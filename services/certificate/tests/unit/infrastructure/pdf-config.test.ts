import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/infrastructure/config.js';
import { PdfLibRenderer } from '../../../src/infrastructure/pdf/pdf-lib-renderer.js';
import { DiskPdfStorage } from '../../../src/infrastructure/pdf/pdf-storage.js';
import { RandomCodeGenerator } from '../../../src/infrastructure/pdf/random-code-generator.js';
import { normalizeCode } from '../../../src/domain/certificate.js';

const input = {
  code: 'EIS-ABCD-EFGH-JKLM',
  userId: '11111111-1111-4111-8111-111111111111',
  courseId: '22222222-2222-4222-8222-222222222222',
  userName: 'María Ñañez Condori',
  courseTitle:
    'Programación de aplicaciones distribuidas con arquitectura hexagonal y alta concurrencia en la nube',
  teacherName: 'Dr. José Pérez',
  completedAt: new Date('2026-12-01T10:00:00Z'),
  issuedAt: new Date('2026-12-01T10:00:05Z'),
  verifyUrl: 'https://eis.test/verificar/EIS-ABCD-EFGH-JKLM',
  contentHash: 'a'.repeat(64),
};

describe('PdfLibRenderer', () => {
  it('genera un PDF válido de una página con el código en los metadatos y un QR', async () => {
    const bytes = await new PdfLibRenderer().render(input);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe('Certificado EIS-ABCD-EFGH-JKLM');
    expect(bytes.byteLength).toBeGreaterThan(2_000);
    expect(bytes.byteLength).toBeLessThan(200_000);
  });
  it('no falla con caracteres que la fuente no codifica', async () => {
    const bytes = await new PdfLibRenderer().render({ ...input, userName: 'Ana 😀 Quispe 漢字' });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
  it('es determinista en tamaño para los mismos datos', async () => {
    const r = new PdfLibRenderer();
    expect((await r.render(input)).byteLength).toBe((await r.render(input)).byteLength);
  });
});

describe('RandomCodeGenerator', () => {
  it('genera códigos válidos y distintos', () => {
    const g = new RandomCodeGenerator();
    const codes = new Set(Array.from({ length: 2000 }, () => g.next()));
    expect(codes.size).toBe(2000);
    for (const c of codes) expect(normalizeCode(c)).toBe(c);
  });
});

describe('DiskPdfStorage (solo desarrollo)', () => {
  let dir: string | undefined;
  afterAll(async () => dir && (await rm(dir, { recursive: true, force: true })));
  it('guarda, lee, es idempotente y rechaza códigos inválidos (sin recorrido de rutas)', async () => {
    dir = await mkdtemp(join(tmpdir(), 'cert-'));
    const s = new DiskPdfStorage(join(dir, 'pdfs'));
    expect(await s.get('EIS-ABCD-EFGH-JKLM')).toBeNull();
    await s.put('EIS-ABCD-EFGH-JKLM', new Uint8Array([1, 2, 3]));
    await s.put('EIS-ABCD-EFGH-JKLM', new Uint8Array([9, 9, 9]));
    expect([...(await s.get('EIS-ABCD-EFGH-JKLM'))!]).toEqual([1, 2, 3]);
    expect(await readdir(join(dir, 'pdfs'))).toEqual(['EIS-ABCD-EFGH-JKLM.pdf']);
    await expect(s.get('../../etc/passwd')).rejects.toThrow();
    await expect(s.put('EIS-ABCD-EFGH-JKL0', new Uint8Array())).rejects.toThrow();
  });
});

describe('loadConfig', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@h/db',
    AUTH_JWKS_URL: 'http://a/jwks',
    AUTH_BASE_URL: 'http://a:3001/',
    CATALOG_BASE_URL: 'http://c:3002/',
    INTERNAL_API_TOKEN: 'token-largo-123',
  };
  it('valores por defecto y barras finales', () => {
    expect(loadConfig(base)).toMatchObject({
      port: 3005,
      pdfStorage: 'database',
      authBaseUrl: 'http://a:3001',
      catalogBaseUrl: 'http://c:3002',
    });
  });
  it('exige el token interno y el directorio del disco', () => {
    expect(() => loadConfig({ ...base, INTERNAL_API_TOKEN: '' })).toThrow(/INTERNAL_API_TOKEN/);
    expect(() => loadConfig({ ...base, PDF_STORAGE: 'disk' })).toThrow(/PDF_DIR/);
  });
  it('en producción: sin disco local salvo permiso explícito y con URL pública', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/PUBLIC_WEB_URL/);
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        PUBLIC_WEB_URL: 'https://eis.edu.pe',
        PDF_STORAGE: 'disk',
        PDF_DIR: '/x',
      }),
    ).toThrow(/ALLOW_DISK_PDF/);
    expect(
      loadConfig({ ...base, NODE_ENV: 'production', PUBLIC_WEB_URL: 'https://eis.edu.pe' })
        .pdfStorage,
    ).toBe('database');
  });
});

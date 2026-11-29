import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import {
  DirectoryUnavailableError,
  type CertificateReader,
  type CertificateRecord,
  type CodeGenerator,
  type DomainEvent,
  type PdfStorage,
  type Tx,
  type UnitOfWork,
} from '../../../src/application/ports/index.js';
import { IssueCertificateUseCase } from '../../../src/application/use-cases/issue-certificate.js';
import {
  DownloadCertificateUseCase,
  ListMyCertificatesUseCase,
  VerifyCertificateUseCase,
} from '../../../src/application/use-cases/queries.js';

class Memory implements UnitOfWork, CertificateReader, PdfStorage {
  certs = new Map<string, CertificateRecord>();
  events: DomainEvent[] = [];
  pdfs = new Map<string, Uint8Array>();
  async run<T>(fn: (tx: Tx) => Promise<T>) {
    return fn({
      insert: async (c) => {
        if (
          [...this.certs.values()].some((x) => x.userId === c.userId && x.courseId === c.courseId)
        )
          return 'user_course_exists';
        if ([...this.certs.values()].some((x) => x.code === c.code)) return 'code_taken';
        this.certs.set(c.id, { ...c });
        return 'inserted';
      },
      outbox: { add: async (e) => void this.events.push(...e) },
    });
  }
  async findByCode(code: string) {
    return [...this.certs.values()].find((c) => c.code === code) ?? null;
  }
  async findByUserCourse(u: string, c: string) {
    return [...this.certs.values()].find((x) => x.userId === u && x.courseId === c) ?? null;
  }
  async listByUser(u: string) {
    return [...this.certs.values()].filter((c) => c.userId === u);
  }
  async put(code: string, bytes: Uint8Array) {
    this.pdfs.set(code, bytes);
  }
  async get(code: string) {
    return this.pdfs.get(code) ?? null;
  }
}

const logger = { info() {}, warn() {}, error() {} };
const USER = randomUUID();
const COURSE = randomUUID();

function setup(
  over: {
    codes?: string[];
    userName?: string | null;
    course?: { title: string; teacherName: string } | null;
  } = {},
) {
  const mem = new Memory();
  const queue = [...(over.codes ?? ['EIS-AAAA-BBBB-CCCC'])];
  const codes: CodeGenerator = { next: () => queue.shift() ?? 'EIS-ZZZZ-ZZZZ-ZZZZ' };
  let renders = 0;
  const state = { down: false };
  const issue = new IssueCertificateUseCase({
    uow: mem,
    reader: mem,
    users: {
      nameOf: async () => {
        if (state.down) throw new DirectoryUnavailableError();
        return over.userName === undefined ? 'Ana Quispe' : over.userName;
      },
    },
    courses: {
      get: async () =>
        over.course === undefined ? { title: 'Algoritmos', teacherName: 'Dr. Pérez' } : over.course,
    },
    renderer: { render: async () => new Uint8Array([++renders]) },
    storage: mem,
    codes,
    clock: { now: () => new Date('2026-12-01T12:00:00Z') },
    logger,
    verifyBaseUrl: 'https://eis.test',
  });
  return { mem, issue, state, renders: () => renders };
}
const go = (s: ReturnType<typeof setup>) =>
  s.issue.execute({
    userId: USER,
    courseId: COURSE,
    completedAt: new Date('2026-12-01T11:00:00Z'),
    requestId: 'r',
  });

describe('IssueCertificateUseCase', () => {
  it('emite con hash, PDF almacenado y un evento', async () => {
    const s = setup();
    expect(await go(s)).toBe('issued');
    const [c] = [...s.mem.certs.values()];
    expect(c).toMatchObject({
      code: 'EIS-AAAA-BBBB-CCCC',
      userName: 'Ana Quispe',
      courseTitle: 'Algoritmos',
      teacherName: 'Dr. Pérez',
    });
    expect(c!.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(s.mem.pdfs.has('EIS-AAAA-BBBB-CCCC')).toBe(true);
    expect(s.mem.events.map((e) => e.type)).toEqual(['certificate.issued']);
  });
  it('es idempotente: repetir no renderiza ni duplica', async () => {
    const s = setup();
    await go(s);
    expect(await go(s)).toBe('exists');
    expect(s.mem.certs.size).toBe(1);
    expect(s.mem.events).toHaveLength(1);
    expect(s.renders()).toBe(1);
  });
  it('reintenta con otro código si choca', async () => {
    const s = setup({ codes: ['EIS-AAAA-BBBB-CCCC', 'EIS-DDDD-EEEE-FFFF'] });
    await s.issue.execute({
      userId: randomUUID(),
      courseId: randomUUID(),
      completedAt: new Date(),
      requestId: 'r',
    }); // ocupa el primer código
    expect(await go(s)).toBe('issued');
    expect([...s.mem.certs.values()].map((c) => c.code).sort()).toEqual([
      'EIS-AAAA-BBBB-CCCC',
      'EIS-DDDD-EEEE-FFFF',
    ]);
  });
  it('omite si el curso o la cuenta no existen; propaga la indisponibilidad', async () => {
    expect(await go(setup({ course: null }))).toBe('skipped');
    expect(await go(setup({ userName: null }))).toBe('skipped');
    const s = setup();
    s.state.down = true;
    await expect(go(s)).rejects.toBeInstanceOf(DirectoryUnavailableError);
    expect(s.mem.certs.size).toBe(0);
  });
  it('falla si no consigue un código libre', async () => {
    const s = setup({ codes: Array(10).fill('EIS-AAAA-BBBB-CCCC') });
    await s.issue.execute({
      userId: randomUUID(),
      courseId: randomUUID(),
      completedAt: new Date(),
      requestId: 'r',
    });
    await expect(go(s)).rejects.toThrow(/código único/);
  });
});

describe('consultas', () => {
  it('verifica con normalización, uniformidad del 404 y detección de alteración', async () => {
    const s = setup();
    await go(s);
    const verify = new VerifyCertificateUseCase({ reader: s.mem });
    expect(await verify.execute(' eis-aaaa-bbbb-cccc ')).toMatchObject({
      valid: true,
      studentName: 'Ana Quispe',
    });
    const msg = async (code: string) => {
      try {
        await verify.execute(code);
      } catch (e) {
        return (e as DomainError).message;
      }
    };
    expect(await msg('EIS-ZZZZ-ZZZZ-ZZZZ')).toBe(await msg('basura'));
    [...s.mem.certs.values()][0]!.userName = 'Otra';
    expect((await verify.execute('EIS-AAAA-BBBB-CCCC')).valid).toBe(false);
  });
  it('lista y descarga solo para el dueño', async () => {
    const s = setup();
    await go(s);
    expect(
      (await new ListMyCertificatesUseCase({ reader: s.mem }).execute(USER)).items,
    ).toHaveLength(1);
    expect(
      (await new ListMyCertificatesUseCase({ reader: s.mem }).execute(randomUUID())).items,
    ).toEqual([]);
    const dl = new DownloadCertificateUseCase({ reader: s.mem, storage: s.mem });
    expect((await dl.execute(USER, 'eis-aaaa-bbbb-cccc')).pdf.byteLength).toBe(1);
    await expect(dl.execute(randomUUID(), 'EIS-AAAA-BBBB-CCCC')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(dl.execute(USER, 'malo')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    s.mem.pdfs.clear();
    await expect(dl.execute(USER, 'EIS-AAAA-BBBB-CCCC')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

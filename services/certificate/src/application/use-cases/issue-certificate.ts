import { randomUUID } from 'node:crypto';
import { contentHashOf } from '../content-hash.js';
import type {
  AppLogger,
  CertificateReader,
  Clock,
  CodeGenerator,
  CourseDirectory,
  PdfRenderer,
  PdfStorage,
  UnitOfWork,
  UserDirectory,
} from '../ports/index.js';

export interface IssueDeps {
  uow: UnitOfWork;
  reader: CertificateReader;
  users: UserDirectory;
  courses: CourseDirectory;
  renderer: PdfRenderer;
  storage: PdfStorage;
  codes: CodeGenerator;
  clock: Clock;
  logger: AppLogger;
  /** URL pública base de la verificación (`<base>/verificar/<código>`). */
  verifyBaseUrl: string;
  newId?: () => string;
  kick?: () => void;
}

export type IssueOutcome = 'issued' | 'exists' | 'skipped';

const MAX_CODE_ATTEMPTS = 5;

/**
 * RF-18: emite el certificado de un curso terminado. Idempotente (índice único por estudiante y curso)
 * y reentrante: si `auth` o el catálogo no responden, lanza `DirectoryUnavailableError` y el mensaje se
 * reintenta; si la cuenta o el curso ya no existen, se omite con registro (DA-003).
 */
export class IssueCertificateUseCase {
  constructor(private readonly d: IssueDeps) {}

  async execute(input: {
    userId: string;
    courseId: string;
    completedAt: Date;
    requestId: string;
  }): Promise<IssueOutcome> {
    const { reader, users, courses, uow, clock, logger } = this.d;
    if (await reader.findByUserCourse(input.userId, input.courseId)) return 'exists';

    const course = await courses.get(input.courseId);
    if (!course) {
      logger.warn({ courseId: input.courseId }, 'certificado omitido: el curso no está publicado');
      return 'skipped';
    }
    const userName = await users.nameOf(input.userId);
    if (!userName) {
      logger.warn({ userId: input.userId }, 'certificado omitido: la cuenta no existe');
      return 'skipped';
    }

    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      const issuedAt = clock.now();
      const content = {
        code: this.d.codes.next(),
        userId: input.userId,
        courseId: input.courseId,
        userName,
        courseTitle: course.title,
        teacherName: course.teacherName,
        completedAt: input.completedAt,
        issuedAt,
      };
      const contentHash = contentHashOf(content);
      const pdf = await this.d.renderer.render({
        ...content,
        contentHash,
        verifyUrl: `${this.d.verifyBaseUrl}/verificar/${content.code}`,
      });
      // DA-P3: primero el PDF; si el proceso cae después, solo queda un PDF huérfano.
      await this.d.storage.put(content.code, pdf);
      const result = await uow.run(async (tx) => {
        const r = await tx.insert({ id: (this.d.newId ?? randomUUID)(), ...content, contentHash });
        if (r === 'inserted') {
          await tx.outbox.add([
            {
              type: 'certificate.issued',
              occurredAt: issuedAt.toISOString(),
              requestId: input.requestId,
              payload: {
                code: content.code,
                userId: content.userId,
                courseId: content.courseId,
                courseTitle: content.courseTitle,
                issuedAt: issuedAt.toISOString(),
              },
            },
          ]);
        }
        return r;
      });
      if (result === 'inserted') {
        this.d.kick?.();
        return 'issued';
      }
      if (result === 'user_course_exists') return 'exists';
      // 'code_taken': se vuelve a intentar con otro código
    }
    throw new Error('No se pudo generar un código único de certificado');
  }
}

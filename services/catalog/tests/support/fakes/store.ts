import type { AuditEntry } from '../../../src/application/ports/audit-log.js';
import type {
  CategoryRecord,
  CourseRecord,
  CoursePatch,
  CourseReader,
  NewCourse,
  Page,
  SubmissionDecision,
  SyllabusSection,
  Tx,
  UnitOfWork,
} from '../../../src/application/ports/course-repository.js';
import type { EnrollmentChecker } from '../../../src/application/ports/enrollment-checker.js';
import type {
  ManagedCourseDto,
  SubmissionDto,
} from '../../../src/application/ports/course-dtos.js';
import {
  buildManagedCourse,
  submissionToDto,
} from '../../../src/application/managed-course-view.js';
import type { CourseStatus, CourseTerms } from '../../../src/domain/course.js';
import { DomainError } from '../../../src/domain/errors.js';
import type { Submission } from '../../../src/domain/submission.js';
import type { CourseDraft } from '../../../src/domain/course-draft.js';
import type { Review } from '../../../src/domain/review.js';
import type { CourseRef } from '../../../src/application/ports/course-repository.js';
import { FakeAuditLog, FakeClock, FakeOutbox } from './index.js';

const DAY = 86_400_000;

export const paidTerms = (priceCents = 9900): CourseTerms => ({
  modality: 'paid',
  priceCents,
  accessStart: null,
  accessEnd: null,
  minProgressPct: null,
});

/** Todo el almacén de escritura y lectura del catálogo en memoria, con reversión al fallar. */
export class FakeStore implements UnitOfWork, CourseReader {
  courses = new Map<string, CourseRecord>();
  sections = new Map<string, SyllabusSection[]>();
  submissions: Submission[] = [];
  reviews: Review[] = [];
  categories = new Map<string, CategoryRecord>();
  /** Spec 017: borradores de cursos vivos y efectos sobre videos. */
  drafts = new Map<string, CourseDraft>();
  pendingVideoCourses = new Set<string>();
  promotedVideos: string[] = [];
  droppedVideos: string[] = [];
  readonly audit = new FakeAuditLog();
  readonly outbox: FakeOutbox;
  private seq = 0;

  constructor(readonly clock: FakeClock = new FakeClock()) {
    this.outbox = new FakeOutbox(clock);
  }

  nextId(prefix = 'id') {
    return `${prefix}-${++this.seq}`;
  }

  // ---------------------------------------------------------------- siembra
  seedCategory(o: Partial<CategoryRecord> = {}): CategoryRecord {
    const id = o.id ?? this.nextId('cat');
    const c = {
      id,
      slug: o.slug ?? `cat-${id}`,
      name: o.name ?? `Categoría ${id}`,
      description: o.description ?? '',
    };
    this.categories.set(id, c);
    return c;
  }

  seedCourse(o: Partial<CourseRecord> & { sections?: SyllabusSection[] } = {}): CourseRecord {
    const id = o.id ?? this.nextId('course');
    const category = o.category ?? this.seedCategory();
    const now = this.clock.now();
    const { sections, ...rest } = o;
    const course: CourseRecord = {
      id,
      slug: `curso-${id}`,
      title: 'Curso de prueba',
      description: 'Descripción',
      category,
      teacherId: 't-1',
      teacherName: 'Ana Pérez',
      status: 'draft',
      version: 1,
      rejectionReason: null,
      publishedAt: null,
      durationSeconds: 0,
      lessonCount: 0,
      ratingSum: 0,
      ratingCount: 0,
      createdAt: now,
      updatedAt: now,
      ...paidTerms(),
      ...rest,
    };
    this.courses.set(id, course);
    this.sections.set(id, sections ?? []);
    if (sections) this.recount(id);
    return course;
  }

  /** Siembra una reseña y la cuenta en la valoración del curso si es visible. */
  seedReview(o: Partial<Review> & { courseId: string }): Review {
    const r: Review = {
      id: this.nextId('rev'),
      studentId: this.nextId('stu'),
      authorName: 'Estudiante',
      rating: 5,
      comment: 'Muy bueno',
      createdAt: this.clock.now(),
      editedAt: null,
      hiddenAt: null,
      hiddenBy: null,
      hiddenReason: null,
      ...o,
    };
    this.reviews.push(r);
    const c = this.courses.get(r.courseId);
    if (c && !r.hiddenAt) {
      c.ratingSum += r.rating;
      c.ratingCount += 1;
    }
    return r;
  }

  seedSubmission(o: Partial<Submission> & { courseId: string }): Submission {
    const s: Submission = {
      id: o.id ?? this.nextId('sub'),
      kind: 'initial',
      status: 'pending',
      proposed: null,
      submittedBy: 't-1',
      submittedAt: this.clock.now(),
      decidedBy: null,
      decidedAt: null,
      reason: null,
      ...o,
    };
    this.submissions.push(s);
    return s;
  }

  static syllabus(sections = 1, lessons = 2): SyllabusSection[] {
    return Array.from({ length: sections }, (_, s) => ({
      id: `sec-${s + 1}`,
      title: `Sección ${s + 1}`,
      lessons: Array.from({ length: lessons }, (_, l) => ({
        id: `les-${s + 1}-${l + 1}`,
        title: `Clase ${l + 1}`,
        durationSeconds: 600,
      })),
    }));
  }

  private recount(courseId: string) {
    const c = this.courses.get(courseId)!;
    const secs = this.sections.get(courseId) ?? [];
    c.lessonCount = secs.reduce((a, s) => a + s.lessons.length, 0);
    c.durationSeconds = secs.reduce(
      (a, s) => a + s.lessons.reduce((x, l) => x + l.durationSeconds, 0),
      0,
    );
  }

  // ------------------------------------------------------------ transacción
  async run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const snapshot = {
      courses: structuredClone(this.courses),
      sections: structuredClone(this.sections),
      submissions: structuredClone(this.submissions),
      reviews: structuredClone(this.reviews),
      categories: structuredClone(this.categories),
      drafts: structuredClone(this.drafts),
      promoted: this.promotedVideos.length,
      dropped: this.droppedVideos.length,
      audit: this.audit.entries.length,
      outbox: this.outbox.rows.length,
    };
    try {
      return await fn(this.tx());
    } catch (err) {
      this.courses = snapshot.courses;
      this.sections = snapshot.sections;
      this.submissions = snapshot.submissions;
      this.reviews = snapshot.reviews;
      this.categories = snapshot.categories;
      this.drafts = snapshot.drafts;
      this.promotedVideos.length = snapshot.promoted;
      this.droppedVideos.length = snapshot.dropped;
      this.audit.entries.length = snapshot.audit;
      this.outbox.rows.length = snapshot.outbox;
      throw err;
    }
  }

  private tx(): Tx {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return {
      audit: { record: (e: AuditEntry) => self.audit.record(e) },
      outbox: { add: (entries) => self.outbox.add(entries) },
      drafts: {
        async lock(id) {
          const d = self.drafts.get(id);
          return d ? structuredClone(d) : null;
        },
        async save(d) {
          self.drafts.set(d.courseId, structuredClone({ ...d, updatedAt: self.clock.now() }));
        },
        async remove(id) {
          self.drafts.delete(id);
        },
        async hasPendingVideos(id) {
          return self.pendingVideoCourses.has(id);
        },
        async promoteVideos(ids) {
          self.promotedVideos.push(...ids);
        },
        async dropVideos(ids) {
          self.droppedVideos.push(...ids);
        },
      },
      categories: {
        async findById(id) {
          const c = self.categories.get(id);
          return c ? { ...c } : null;
        },
        async insert(c) {
          const dup = [...self.categories.values()].some(
            (x) => x.slug === c.slug || x.name === c.name,
          );
          if (dup) throw new DomainError('CONFLICT', 'Ya existe una categoría con ese nombre');
          self.categories.set(c.id, { ...c });
        },
        async update(id, patch) {
          const c = self.categories.get(id)!;
          if (
            patch.name &&
            [...self.categories.values()].some((x) => x.id !== id && x.name === patch.name)
          ) {
            throw new DomainError('CONFLICT', 'Ya existe una categoría con ese nombre');
          }
          Object.assign(c, patch);
        },
      },
      reviews: {
        async insert(r) {
          if (self.reviews.some((x) => x.courseId === r.courseId && x.studentId === r.studentId)) {
            throw new DomainError('REVIEW_EXISTS', 'Ya reseñaste este curso');
          }
          self.reviews.push(structuredClone(r));
        },
        async lockMine(courseId, studentId) {
          const r = self.reviews.find((x) => x.courseId === courseId && x.studentId === studentId);
          return r ? structuredClone(r) : null;
        },
        async lockById(id) {
          const r = self.reviews.find((x) => x.id === id);
          return r ? structuredClone(r) : null;
        },
        async update(id, patch) {
          Object.assign(
            self.reviews.find((x) => x.id === id)!,
            patch,
          );
        },
        async adjustRating(courseId, d) {
          const c = self.courses.get(courseId)!;
          c.ratingSum += d.sum;
          c.ratingCount += d.count;
        },
      },
      courses: {
        async insert(n: NewCourse) {
          if ([...self.courses.values()].some((c) => c.slug === n.slug))
            throw new DomainError('SLUG_TAKEN', 'slug repetido');
          self.seedCourse({
            id: n.id,
            slug: n.slug,
            title: n.title,
            description: n.description,
            category: self.categories.get(n.categoryId)!,
            teacherId: n.teacherId,
            teacherName: n.teacherName,
            ...n.terms,
          });
        },
        async lock(id) {
          const c = self.courses.get(id);
          return c ? structuredClone(c) : null;
        },
        async update(id, expectedVersion, patch: CoursePatch, now) {
          const c = self.courses.get(id)!;
          if (c.version !== expectedVersion) return false;
          const { categoryId, terms, ...rest } = patch;
          Object.assign(c, rest);
          if (categoryId) c.category = self.categories.get(categoryId)!;
          if (terms) Object.assign(c, terms);
          c.version += 1;
          c.updatedAt = now;
          return true;
        },
        async syllabusOf(id) {
          return structuredClone(self.sections.get(id) ?? []);
        },
        async replaceSyllabus(id, sections) {
          // Como en Prisma: el video vigente de cada clase que se conserva no cambia.
          const videos = new Map(
            (self.sections.get(id) ?? []).flatMap((s) =>
              s.lessons.map((l) => [l.id, l.videoId ?? null]),
            ),
          );
          self.sections.set(
            id,
            structuredClone(sections).map((s) => ({
              ...s,
              lessons: s.lessons.map((l) => ({
                id: l.id,
                title: l.title,
                durationSeconds: l.durationSeconds,
                videoId: videos.get(l.id) ?? null,
              })),
            })),
          );
          self.recount(id);
        },
        async setLessonVideos(id, videos) {
          const byId = new Map(videos.map((v) => [v.lessonId, v.videoId]));
          for (const s of self.sections.get(id) ?? [])
            for (const l of s.lessons) if (byId.has(l.id)) l.videoId = byId.get(l.id)!;
        },
      },
      submissions: {
        async insert(s) {
          if (
            s.status === 'pending' &&
            self.submissions.some((x) => x.courseId === s.courseId && x.status === 'pending')
          ) {
            throw new DomainError('CHANGE_ALREADY_PENDING', 'Ya hay una revisión pendiente');
          }
          self.submissions.push(structuredClone(s));
        },
        async findPending(courseId) {
          const s = self.submissions.find((x) => x.courseId === courseId && x.status === 'pending');
          return s ? structuredClone(s) : null;
        },
        async findById(id) {
          const s = self.submissions.find((x) => x.id === id);
          return s ? structuredClone(s) : null;
        },
        async lock(id) {
          const s = self.submissions.find((x) => x.id === id);
          return s ? structuredClone(s) : null;
        },
        async decide(id, d: SubmissionDecision) {
          const s = self.submissions.find((x) => x.id === id)!;
          s.status = d.status;
          s.decidedBy = d.decidedBy;
          s.decidedAt = d.decidedAt;
          s.reason = d.reason ?? null;
        },
      },
    };
  }

  // ---------------------------------------------------------------- lecturas
  private ref(c: CourseRecord | undefined): CourseRef | null {
    return c
      ? {
          id: c.id,
          slug: c.slug,
          status: c.status,
          teacherId: c.teacherId,
          category: { ...c.category },
        }
      : null;
  }
  async courseRefBySlug(slug: string) {
    return this.ref([...this.courses.values()].find((c) => c.slug === slug));
  }
  async courseRefById(id: string) {
    return this.ref(this.courses.get(id));
  }
  async findReview(courseId: string, studentId: string) {
    const r = this.reviews.find((x) => x.courseId === courseId && x.studentId === studentId);
    return r ? structuredClone(r) : null;
  }

  async getManaged(
    courseId: string,
    opts: { includeHistory?: boolean; overlayDraft?: boolean } = {},
  ): Promise<ManagedCourseDto | null> {
    const course = this.courses.get(courseId);
    if (!course) return null;
    const draft = this.drafts.get(courseId);
    return buildManagedCourse({
      course,
      sections: this.sections.get(courseId) ?? [],
      submissions: this.submissions.filter((s) => s.courseId === courseId),
      includeHistory: opts.includeHistory,
      draft: draft
        ? {
            draft,
            category: this.categories.get(draft.content.categoryId) ?? course.category,
            overlay: opts.overlayDraft !== false,
          }
        : undefined,
    });
  }

  async listByTeacher(
    teacherId: string,
    o: { status?: CourseStatus; cursor?: string; limit: number },
  ): Promise<Page<ManagedCourseDto>> {
    const all = [...this.courses.values()]
      .filter((c) => c.teacherId === teacherId && (!o.status || c.status === o.status))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.id.localeCompare(a.id));
    const start = o.cursor ? Number(o.cursor) : 0;
    const slice = all.slice(start, start + o.limit);
    const items = slice.map((c) => {
      const m = buildManagedCourse({
        course: c,
        sections: [],
        submissions: this.submissions.filter((s) => s.courseId === c.id),
      });
      return {
        id: m.id,
        slug: m.slug,
        title: m.title,
        status: m.status,
        version: m.version,
        rejectionReason: m.rejectionReason,
        hasPendingChange: m.hasPendingChange,
        updatedAt: m.updatedAt,
      } as ManagedCourseDto;
    });
    return { items, nextCursor: start + o.limit < all.length ? String(start + o.limit) : null };
  }

  async listAudit(
    f: { courseId?: string; actorId?: string; teacherId?: string; action?: string },
    o: { cursor?: string; limit: number },
  ) {
    const rows = this.audit.entries
      .map((e, i) => ({ e, id: i + 1 }))
      .filter(
        ({ e }) =>
          (!f.courseId || e.courseId === f.courseId) && (!f.actorId || e.actorId === f.actorId),
      )
      .filter(({ e }) => !f.action || e.action === f.action)
      .filter(
        ({ e }) => !f.teacherId || this.courses.get(e.courseId ?? '')?.teacherId === f.teacherId,
      )
      .filter(({ id }) => !o.cursor || id < Number(o.cursor))
      .reverse();
    const page = rows.slice(0, o.limit);
    return {
      items: page.map(({ e, id }) => ({
        id: String(id),
        action: e.action,
        actorId: e.actorId,
        courseId: e.courseId ?? null,
        courseTitle: this.courses.get(e.courseId ?? '')?.title ?? null,
        before: e.before ?? null,
        after: e.after ?? null,
        createdAt: this.clock.now().toISOString(),
      })),
      nextCursor: rows.length > o.limit ? String(page.at(-1)!.id) : null,
    };
  }

  async listManaged(o: { status?: CourseStatus; q?: string; cursor?: string; limit: number }) {
    const norm = (x: string) =>
      x
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const all = [...this.courses.values()]
      .filter((c) => !o.status || c.status === o.status)
      .filter((c) => !o.q || norm(`${c.title} ${c.teacherName}`).includes(norm(o.q)))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.id.localeCompare(a.id));
    const start = o.cursor ? Number(o.cursor) : 0;
    const items = all.slice(start, start + o.limit).map((c) => ({
      id: c.id,
      slug: c.slug,
      title: c.title,
      status: c.status,
      version: c.version,
      rejectionReason: c.rejectionReason,
      hasPendingChange: this.submissions.some(
        (s) => s.courseId === c.id && s.status === 'pending' && s.kind === 'change',
      ),
      updatedAt: c.updatedAt.toISOString(),
      teacher: { id: c.teacherId, name: c.teacherName },
    }));
    return { items, nextCursor: start + o.limit < all.length ? String(start + o.limit) : null };
  }

  async listSubmissions(o: {
    status: Submission['status'];
    cursor?: string;
    limit: number;
  }): Promise<Page<SubmissionDto>> {
    const all = this.submissions
      .filter((s) => s.status === o.status)
      .sort(
        (a, b) => a.submittedAt.getTime() - b.submittedAt.getTime() || a.id.localeCompare(b.id),
      );
    const start = o.cursor ? Number(o.cursor) : 0;
    const slice = all.slice(start, start + o.limit);
    return {
      items: slice.map((s) => {
        const c = this.courses.get(s.courseId);
        return submissionToDto(s, {
          courseTitle: c?.title ?? '',
          teacherName: c?.teacherName ?? '',
        });
      }),
      nextCursor: start + o.limit < all.length ? String(start + o.limit) : null,
    };
  }
}

export class FakeEnrollmentChecker implements EnrollmentChecker {
  readonly enrolled = new Map<string, Set<string>>();
  enroll(courseId: string, userId: string) {
    if (!this.enrolled.has(courseId)) this.enrolled.set(courseId, new Set());
    this.enrolled.get(courseId)!.add(userId);
  }
  async isEnrolled(userId: string, courseId: string) {
    return this.enrolled.get(courseId)?.has(userId) ?? false;
  }
  async hasEnrollments(courseId: string) {
    return (this.enrolled.get(courseId)?.size ?? 0) > 0;
  }
}

export { DAY };

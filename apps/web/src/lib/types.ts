export type Modality = 'paid' | 'free_limited';

export interface Category {
  id: string;
  slug: string;
  name: string;
  description: string;
}
export interface Rating {
  average: number | null;
  count: number;
}
export interface AccessWindow {
  start: string;
  end: string;
  minProgressPct: number;
  state: 'upcoming' | 'open' | 'closed';
}
export interface CourseSummary {
  id: string;
  slug: string;
  title: string;
  category: Category;
  teacher: { id: string; name: string };
  durationSeconds: number;
  modality: Modality;
  priceCents: number | null;
  currency?: 'PEN';
  accessWindow?: AccessWindow | null;
  rating: Rating;
  /** `null` en un curso «Próximamente» que aún no se publicó. */
  publishedAt: string | null;
  /** Spec 017 (FR-026): «Próximamente» se ve, pero no se compra ni se inscribe. */
  status?: 'published' | 'coming_soon';
  available?: boolean;
}
export interface CoursePage {
  items: CourseSummary[];
  page: number;
  pageSize: number;
  total: number;
}
export interface Lesson {
  id: string;
  title: string;
  durationSeconds: number;
  position: number;
}
export interface Section {
  id: string;
  title: string;
  position: number;
  lessons: Lesson[];
}
export interface CourseDetail extends CourseSummary {
  description: string;
  lessonCount: number;
  sections: Section[];
}
export interface Review {
  id: string;
  rating: number;
  comment: string;
  authorName: string;
  createdAt: string;
  editedAt: string | null;
}
export interface ReviewPage {
  items: Review[];
  page: number;
  pageSize: number;
  total: number;
  rating: Rating;
}
export interface User {
  id: string;
  name: string;
  email: string;
  role: 'student' | 'teacher' | 'director';
  emailVerified: boolean;
  createdAt: string;
}
export interface CertificateVerification {
  valid: boolean;
  code: string;
  studentName: string;
  courseTitle: string;
  teacherName: string;
  completedAt: string;
  issuedAt: string;
  contentHash: string;
}

/** Spec 017 (US7): versión en borrador de un curso publicado o «Próximamente». */
export interface DraftSummary {
  status: 'editing' | 'in_review';
  lastRejectionReason: string | null;
  updatedAt: string;
}

/** Spec 017 (FR-036): qué cambia un envío respecto de lo publicado. */
export interface CourseDiff {
  hasChanges: boolean;
  fields: Array<{ field: string; before: unknown; after: unknown }>;
  sections: {
    added: Array<{ id: string; title: string }>;
    removed: Array<{ id: string; title: string }>;
    moved: Array<{ id: string; from: number; to: number }>;
    renamed: Array<{ id: string; before: string; after: string }>;
  };
  lessons: {
    added: Array<{ id: string; title: string }>;
    removed: Array<{ id: string; title: string }>;
    moved: Array<{ id: string; from: number; to: number }>;
    renamed: Array<{ id: string; before: string; after: string }>;
    videoChanged: Array<{
      lessonId: string;
      title: string;
      before: string | null;
      after: string | null;
    }>;
  };
}

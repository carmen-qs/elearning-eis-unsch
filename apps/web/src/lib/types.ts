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
  publishedAt: string;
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

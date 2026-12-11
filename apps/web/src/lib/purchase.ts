import type { PurchaseView } from './checkout-state';

export interface Quote {
  courseSlug: string;
  currency: 'PEN';
  originalAmountCents: number;
  discountPct: number;
  amountCents: number;
}
export interface PurchaseResult {
  purchase: PurchaseView & {
    courseId: string;
    courseSlug: string;
    couponCode: string | null;
    currency: 'PEN';
    originalAmountCents: number;
    createdAt: string;
  };
  enrollment: {
    id: string;
    courseId: string;
    courseSlug: string;
    type: 'PAID' | 'FREE';
    expiresAt: string | null;
    hasAccess: boolean;
  } | null;
  /** Solo en un 202 cuando el banco pide autenticación 3DS. */
  action?: { type: 'three_ds' };
}
export type PurchaseItem = PurchaseResult['purchase'];
export interface PurchasePage {
  items: PurchaseItem[];
  page: number;
  pageSize: number;
  total: number;
}
export interface EnrollmentItem {
  id: string;
  courseId: string;
  courseSlug: string;
  type: 'PAID' | 'FREE';
  expiresAt: string | null;
  hasAccess: boolean;
  createdAt: string;
}
export interface CourseProgress {
  courseId: string;
  totalLessons: number;
  completedLessons: number;
  progressPct: number;
  minProgressPct: number | null;
  courseCompleted: boolean;
  lessons: Array<{
    lessonId: string;
    position: number;
    durationSeconds: number;
    positionSeconds: number;
    completed: boolean;
  }>;
}
export interface Playback {
  lessonId: string;
  /** Spec 015: `file` (MP4/WebM firmado) o `stream` (HLS de Cloudflare, opción). */
  kind: 'file' | 'stream';
  url: string;
  embedUrl: string | null;
  /** Subtítulos WebVTT firmados con la misma vigencia. */
  captionsUrl: string | null;
  expiresAt: string;
  resumePositionSeconds: number;
  completed: boolean;
}
export interface CertificateItem {
  code: string;
  courseId: string;
  courseTitle: string;
  teacherName: string;
  completedAt: string;
  issuedAt: string;
}

import type { CatalogQuery } from '../../domain/catalog-query.js';
import type { Rating } from '../../domain/rating.js';

/** DTOs de lectura pública: ya tienen la forma del JSON del contrato (`openapi.yaml`). */
export interface CategoryDto {
  id: string;
  slug: string;
  name: string;
  description: string;
}

export interface AccessWindowDto {
  start: string;
  end: string;
  minProgressPct: number;
  /** Lo calcula el caso de uso con el reloj; el modelo de lectura no lo informa. */
  state?: 'upcoming' | 'open' | 'closed';
}

export interface CourseSummaryDto {
  id: string;
  slug: string;
  title: string;
  category: CategoryDto;
  teacher: { id: string; name: string };
  durationSeconds: number;
  modality: 'paid' | 'free_limited';
  priceCents: number | null;
  currency: 'PEN';
  accessWindow: AccessWindowDto | null;
  rating: Rating;
  /** `null` mientras el curso está «Próximamente» y nunca se publicó. */
  publishedAt: string | null;
  /** Spec 017 (FR-026): `coming_soon` se ve en el catálogo, pero no se compra ni se reproduce. */
  status: 'published' | 'coming_soon';
  available: boolean;
}

export interface CoursePageDto {
  items: CourseSummaryDto[];
  page: number;
  pageSize: number;
  total: number;
}

export interface LessonDto {
  id: string;
  title: string;
  durationSeconds: number;
  position: number;
}

export interface SectionDto {
  id: string;
  title: string;
  position: number;
  lessons: LessonDto[];
}

export interface CourseDetailDto extends CourseSummaryDto {
  description: string;
  lessonCount: number;
  sections: SectionDto[];
}

export interface ReviewDto {
  id: string;
  rating: number;
  comment: string;
  authorName: string;
  createdAt: string;
  editedAt: string | null;
}

export interface ReviewPageDto {
  items: ReviewDto[];
  page: number;
  pageSize: number;
  total: number;
  rating: Rating;
}

/** Lecturas públicas (solo cursos publicados). Las implementa la réplica con respaldo al primario. */
export interface CatalogReadModel {
  /** Excluye los cursos gratuitos con la ventana vencida a la fecha `now`. */
  listCourses(query: CatalogQuery, now: Date): Promise<CoursePageDto>;
  /** `null` si no existe o no está publicado (el motivo nunca se distingue, FR-002). */
  getCourse(slug: string): Promise<CourseDetailDto | null>;
  listReviews(slug: string, page: number, pageSize: number): Promise<ReviewPageDto | null>;
  listCategories(): Promise<CategoryDto[]>;
}

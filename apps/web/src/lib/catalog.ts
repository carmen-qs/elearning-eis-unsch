import { api } from './api';
import { toApiQuery, type CatalogFilters } from './catalog-query';
import type { Category, CourseDetail, CoursePage, ReviewPage } from './types';

/** Los datos del catálogo se cachean 60 s en Next (DA-003): una visita no es una llamada al backend. */
const CACHE = { revalidate: 60 } as const;

export const fetchCategories = () =>
  api<{ items: Category[] }>('/api/catalog/categories', { next: CACHE }).then((r) => r.items);
export const fetchCourses = (f: CatalogFilters, pageSize = 12) =>
  api<CoursePage>(`/api/catalog/courses?${toApiQuery(f, pageSize)}`, { next: CACHE });
export const fetchCourse = (slug: string) =>
  api<CourseDetail>(`/api/catalog/courses/${encodeURIComponent(slug)}`, { next: CACHE });
export const fetchReviews = (slug: string) =>
  api<ReviewPage>(`/api/catalog/courses/${encodeURIComponent(slug)}/reviews?pageSize=5`, {
    next: CACHE,
  });

import { randomUUID } from 'node:crypto';
import type { Harness } from './harness.js';

const slugify = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export async function seedCategory(
  h: Harness,
  o: { name?: string; slug?: string; description?: string },
): Promise<string> {
  const id = randomUUID();
  const name = o.name ?? `Categoría ${id.slice(0, 6)}`;
  await h.db.write.$executeRawUnsafe(
    `INSERT INTO catalog.categories (id, slug, name, description) VALUES ($1::uuid, $2, $3, $4)`,
    id,
    o.slug ?? `${slugify(name)}-${id.slice(0, 4)}`,
    name,
    o.description ?? '',
  );
  return id;
}

export interface SeedCourseOptions {
  title?: string;
  description?: string;
  slug?: string;
  categoryId?: string;
  teacherId?: string;
  teacherName?: string;
  modality?: 'paid' | 'free_limited';
  priceCents?: number;
  /** Solo `free_limited`. */
  accessStart?: Date;
  accessEnd?: Date;
  minProgressPct?: number;
  sections?: number;
  lessonsPerSection?: number;
  /** Reseñas visibles sembradas (valoraciones). Actualizan rating_sum y rating_count. */
  ratings?: number[];
  publishedAt?: Date;
  /** Por defecto `published`. Los demás estados no se muestran al público (FR-002). */
  status?: 'draft' | 'in_review' | 'published' | 'rejected' | 'coming_soon';
}

/** Inserta un curso (por defecto **publicado**) con temario y reseñas por SQL (sin pasar por la API). */
export async function seedPublishedCourse(h: Harness, o: SeedCourseOptions) {
  const id = randomUUID();
  const title = o.title ?? `Curso ${id.slice(0, 6)}`;
  const slug = o.slug ?? `${slugify(title)}-${id.slice(0, 6)}`;
  const categoryId = o.categoryId ?? (await seedCategory(h, {}));
  const modality = o.modality ?? 'paid';
  const day = 86_400_000;
  const start = o.accessStart ?? new Date(Date.now() - day);
  const end = o.accessEnd ?? new Date(Date.now() + 30 * day);
  const sections = o.sections ?? 1;
  const lessonsPerSection = o.lessonsPerSection ?? 2;
  const ratings = o.ratings ?? [];
  const status = o.status ?? 'published';

  await h.db.write.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      `INSERT INTO catalog.courses
         (id, slug, title, description, category_id, teacher_id, teacher_name, status, modality,
          price_cents, access_start, access_end, min_progress_pct, published_at,
          duration_seconds, lesson_count, rating_sum, rating_count)
       VALUES ($1::uuid,$2,$3,$4,$5::uuid,$6::uuid,$7,$18::catalog."CourseStatus",$8::catalog."Modality",$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      id,
      slug,
      title,
      o.description ?? 'Descripción del curso de prueba',
      categoryId,
      o.teacherId ?? randomUUID(),
      o.teacherName ?? 'Docente de prueba',
      modality,
      modality === 'paid' ? (o.priceCents ?? 9900) : null,
      modality === 'free_limited' ? start : null,
      modality === 'free_limited' ? end : null,
      modality === 'free_limited' ? (o.minProgressPct ?? 80) : null,
      status === 'published' ? (o.publishedAt ?? new Date()) : null,
      sections * lessonsPerSection * 600,
      sections * lessonsPerSection,
      ratings.reduce((a, b) => a + b, 0),
      ratings.length,
      status,
    );
    for (let s = 1; s <= sections; s++) {
      const sectionId = randomUUID();
      await tx.$executeRawUnsafe(
        `INSERT INTO catalog.sections (id, course_id, title, position) VALUES ($1::uuid,$2::uuid,$3,$4)`,
        sectionId,
        id,
        `Sección ${s}`,
        s,
      );
      for (let l = 1; l <= lessonsPerSection; l++) {
        await tx.$executeRawUnsafe(
          `INSERT INTO catalog.lessons (id, section_id, course_id, title, duration_seconds, position)
           VALUES ($1::uuid,$2::uuid,$3::uuid,$4,600,$5)`,
          randomUUID(),
          sectionId,
          id,
          `Clase ${s}.${l}`,
          l,
        );
      }
    }
    for (const [i, rating] of ratings.entries()) {
      await tx.$executeRawUnsafe(
        `INSERT INTO catalog.reviews (id, course_id, student_id, author_name, rating, comment)
         VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)`,
        randomUUID(),
        id,
        randomUUID(),
        `Estudiante ${i + 1}`,
        rating,
        `Comentario ${i + 1}`,
      );
    }
  });
  return { id, slug, title, categoryId };
}

/** Inserta una reseña oculta por la Dirección (no cuenta en la valoración). */
export async function seedHiddenReview(h: Harness, courseId: string, rating = 1) {
  await h.db.write.$executeRawUnsafe(
    `INSERT INTO catalog.reviews (id, course_id, student_id, author_name, rating, comment, hidden_at, hidden_by, hidden_reason)
     VALUES ($1::uuid,$2::uuid,$3::uuid,'Anónimo',$4,'Comentario inapropiado',now(),$5::uuid,'Lenguaje ofensivo')`,
    randomUUID(),
    courseId,
    randomUUID(),
    rating,
    randomUUID(),
  );
}

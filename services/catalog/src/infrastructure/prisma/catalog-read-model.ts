import { Prisma } from './generated/client.js';
import type {
  CatalogReadModel,
  CategoryDto,
  CourseDetailDto,
  CoursePageDto,
  CourseSummaryDto,
  ReviewPageDto,
} from '../../application/ports/catalog-read-model.js';
import type { CatalogQuery } from '../../domain/catalog-query.js';
import { presentRating } from '../../domain/rating.js';
import type { CatalogPrismaClient } from './client.js';
import type { ReadExecutor } from './read-executor.js';

interface ListRow {
  id: string;
  slug: string;
  title: string;
  category_id: string;
  category_slug: string;
  category_name: string;
  category_description: string;
  teacher_id: string;
  teacher_name: string;
  duration_seconds: number;
  modality: 'paid' | 'free_limited';
  price_cents: number | null;
  access_start: Date | null;
  access_end: Date | null;
  min_progress_pct: number | null;
  rating_sum: number;
  rating_count: number;
  published_at: Date | null;
  status: 'published' | 'coming_soon';
  total: bigint;
}

const iso = (d: Date | null) => (d ? d.toISOString() : '');

function accessWindowOf(c: {
  modality: string;
  accessStart: Date | null;
  accessEnd: Date | null;
  minProgressPct: number | null;
}) {
  if (c.modality !== 'free_limited' || !c.accessStart || !c.accessEnd) return null;
  return {
    start: iso(c.accessStart),
    end: iso(c.accessEnd),
    minProgressPct: c.minProgressPct ?? 0,
  };
}

/** Lecturas públicas sobre la réplica (con respaldo al primario). Solo cursos publicados (FR-002). */
export class PrismaCatalogReadModel implements CatalogReadModel {
  constructor(private readonly reads: ReadExecutor<CatalogPrismaClient>) {}

  listCourses(query: CatalogQuery, now: Date): Promise<CoursePageDto> {
    return this.reads.run(async (db) => {
      // Texto del usuario siempre como parámetro: `websearch_to_tsquery` nunca falla por sintaxis.
      const tsquery = query.q
        ? Prisma.sql`websearch_to_tsquery('catalog.es_unaccent', ${query.q})`
        : null;
      const where: Prisma.Sql[] = [
        Prisma.sql`c.status IN ('published', 'coming_soon')`,
        // Un curso gratuito con la ventana vencida sale del listado (sigue accesible por su detalle).
        Prisma.sql`(c.modality = 'paid' OR c.access_end > ${now}::timestamptz)`,
      ];
      if (tsquery) where.push(Prisma.sql`c.search_vector @@ ${tsquery}`);
      if (query.category) where.push(Prisma.sql`cat.slug = ${query.category}`);
      // Un curso gratuito cuenta como precio 0.
      if (query.minPrice !== undefined)
        where.push(Prisma.sql`COALESCE(c.price_cents, 0) >= ${query.minPrice}`);
      if (query.maxPrice !== undefined)
        where.push(Prisma.sql`COALESCE(c.price_cents, 0) <= ${query.maxPrice}`);
      if (query.modality)
        where.push(Prisma.sql`c.modality = ${query.modality}::catalog."Modality"`);
      if (query.minRating !== undefined) where.push(Prisma.sql`c.rating_avg >= ${query.minRating}`);

      const orderBy = {
        relevance: tsquery
          ? Prisma.sql`ts_rank_cd(c.search_vector, ${tsquery}) DESC, c.published_at DESC NULLS LAST, c.id`
          : Prisma.sql`c.published_at DESC NULLS LAST, c.id`,
        newest: Prisma.sql`c.published_at DESC NULLS LAST, c.id`,
        rating: Prisma.sql`c.rating_avg DESC NULLS LAST, c.rating_count DESC, c.id`,
        price_asc: Prisma.sql`COALESCE(c.price_cents, 0) ASC, c.id`,
        price_desc: Prisma.sql`COALESCE(c.price_cents, 0) DESC, c.id`,
      }[query.sort];
      const whereSql = Prisma.join(where, ' AND ');
      const offset = (query.page - 1) * query.pageSize;

      const rows = await db.$queryRaw<ListRow[]>(Prisma.sql`
        SELECT c.id, c.slug, c.title,
               cat.id AS category_id, cat.slug AS category_slug, cat.name AS category_name,
               cat.description AS category_description,
               c.teacher_id, c.teacher_name, c.duration_seconds, c.modality, c.price_cents,
               c.access_start, c.access_end, c.min_progress_pct, c.rating_sum, c.rating_count,
               c.published_at, c.status::text AS status, COUNT(*) OVER() AS total
          FROM catalog.courses c
          JOIN catalog.categories cat ON cat.id = c.category_id
         WHERE ${whereSql}
         ORDER BY ${orderBy}
         LIMIT ${query.pageSize} OFFSET ${offset}`);

      let total = rows.length > 0 ? Number(rows[0]!.total) : 0;
      if (rows.length === 0 && query.page > 1) {
        // Página más allá del final: el total real hay que contarlo aparte.
        const [r] = await db.$queryRaw<Array<{ n: bigint }>>(Prisma.sql`
          SELECT COUNT(*) AS n FROM catalog.courses c
            JOIN catalog.categories cat ON cat.id = c.category_id WHERE ${whereSql}`);
        total = Number(r?.n ?? 0);
      }
      return {
        items: rows.map(toSummary),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  getCourse(slug: string): Promise<CourseDetailDto | null> {
    return this.reads.run(async (db) => {
      const c = await db.course.findFirst({
        where: { slug, status: { in: ['published', 'coming_soon'] } },
        select: {
          id: true,
          slug: true,
          title: true,
          status: true,
          description: true,
          teacherId: true,
          teacherName: true,
          durationSeconds: true,
          lessonCount: true,
          modality: true,
          priceCents: true,
          accessStart: true,
          accessEnd: true,
          minProgressPct: true,
          ratingSum: true,
          ratingCount: true,
          publishedAt: true,
          category: true,
          sections: {
            orderBy: { position: 'asc' },
            select: {
              id: true,
              title: true,
              position: true,
              lessons: {
                orderBy: { position: 'asc' },
                select: { id: true, title: true, durationSeconds: true, position: true },
              },
            },
          },
        },
      });
      if (!c) return null;
      return {
        id: c.id,
        slug: c.slug,
        title: c.title,
        description: c.description,
        category: toCategory(c.category),
        teacher: { id: c.teacherId, name: c.teacherName },
        durationSeconds: c.durationSeconds,
        lessonCount: c.lessonCount,
        modality: c.modality,
        priceCents: c.priceCents,
        currency: 'PEN',
        accessWindow: accessWindowOf(c),
        rating: presentRating(c.ratingSum, c.ratingCount),
        publishedAt: c.publishedAt ? c.publishedAt.toISOString() : null,
        status: c.status === 'coming_soon' ? 'coming_soon' : 'published',
        available: c.status === 'published',
        sections: c.sections,
      };
    });
  }

  listReviews(slug: string, page: number, pageSize: number): Promise<ReviewPageDto | null> {
    return this.reads.run(async (db) => {
      const course = await db.course.findFirst({
        where: { slug, status: 'published' },
        select: { id: true, ratingSum: true, ratingCount: true },
      });
      if (!course) return null;
      const where = { courseId: course.id, hiddenAt: null };
      const [total, items] = await Promise.all([
        db.review.count({ where }),
        db.review.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            rating: true,
            comment: true,
            authorName: true,
            createdAt: true,
            editedAt: true,
          },
        }),
      ]);
      return {
        items: items.map((r) => ({
          id: r.id,
          rating: r.rating,
          comment: r.comment,
          authorName: r.authorName,
          createdAt: r.createdAt.toISOString(),
          editedAt: r.editedAt ? r.editedAt.toISOString() : null,
        })),
        page,
        pageSize,
        total,
        rating: presentRating(course.ratingSum, course.ratingCount),
      };
    });
  }

  listCategories(): Promise<CategoryDto[]> {
    return this.reads.run(async (db) => {
      const rows = await db.category.findMany({ orderBy: { name: 'asc' } });
      return rows.map(toCategory);
    });
  }
}

const toCategory = (c: {
  id: string;
  slug: string;
  name: string;
  description: string;
}): CategoryDto => ({
  id: c.id,
  slug: c.slug,
  name: c.name,
  description: c.description,
});

function toSummary(r: ListRow): CourseSummaryDto {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    category: {
      id: r.category_id,
      slug: r.category_slug,
      name: r.category_name,
      description: r.category_description,
    },
    teacher: { id: r.teacher_id, name: r.teacher_name },
    durationSeconds: r.duration_seconds,
    modality: r.modality,
    priceCents: r.price_cents,
    currency: 'PEN',
    accessWindow: accessWindowOf({
      modality: r.modality,
      accessStart: r.access_start,
      accessEnd: r.access_end,
      minProgressPct: r.min_progress_pct,
    }),
    rating: presentRating(r.rating_sum, r.rating_count),
    publishedAt: r.published_at ? r.published_at.toISOString() : null,
    status: r.status,
    available: r.status === 'published',
  };
}

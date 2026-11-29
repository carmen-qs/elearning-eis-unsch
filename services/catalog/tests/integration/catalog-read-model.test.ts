import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseCatalogQuery, type CatalogQuery } from '../../src/domain/catalog-query.js';
import { seedCategory, seedHiddenReview, seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const NOW = () => new Date();

const query = (raw: Record<string, unknown> = {}): CatalogQuery => {
  const r = parseCatalogQuery(raw);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.query;
};
const reads = () => h.container.publicDeps.reads;
const titles = async (raw: Record<string, unknown> = {}) =>
  (await reads().listCourses(query(raw), NOW())).items.map((c) => c.title);

let ids: Record<string, string>;

beforeEach(async () => {
  await h.reset();
  const bd = await seedCategory(h, { name: 'Bases de Datos', slug: 'bases-de-datos' });
  const prog = await seedCategory(h, { name: 'Programación', slug: 'programacion' });
  const redes = await seedCategory(h, { name: 'Redes', slug: 'redes' });
  const A = await seedPublishedCourse(h, {
    title: 'Introducción a SQL',
    categoryId: bd,
    teacherName: 'María Pérez',
    priceCents: 9900,
    ratings: [5, 4, 5],
    publishedAt: ago(3),
    sections: 2,
    lessonsPerSection: 2,
  });
  const B = await seedPublishedCourse(h, {
    title: 'Programación avanzada',
    categoryId: prog,
    teacherName: 'Luis Soto',
    priceCents: 19900,
    ratings: [3],
    publishedAt: ago(2),
  });
  const C = await seedPublishedCourse(h, {
    title: 'Redes básicas',
    categoryId: redes,
    modality: 'free_limited',
    accessStart: ago(2),
    accessEnd: new Date(Date.now() + 10 * DAY),
    minProgressPct: 75,
    publishedAt: ago(1),
  });
  const D = await seedPublishedCourse(h, {
    title: 'Administración de Postgres',
    categoryId: bd,
    priceCents: 4900,
    ratings: [4, 4],
    publishedAt: ago(4),
  });
  const E = await seedPublishedCourse(h, {
    title: 'Curso viejo gratis',
    categoryId: redes,
    modality: 'free_limited',
    accessStart: ago(30),
    accessEnd: ago(1),
    minProgressPct: 60,
    publishedAt: ago(5),
  });
  const F = await seedPublishedCourse(h, {
    title: 'Borrador secreto',
    categoryId: bd,
    status: 'draft',
  });
  const G = await seedPublishedCourse(h, {
    title: 'Pendiente de revisión secreto',
    categoryId: bd,
    status: 'in_review',
  });
  const H = await seedPublishedCourse(h, {
    title: 'Rechazado secreto',
    categoryId: bd,
    status: 'rejected',
  });
  ids = {
    A: A.slug,
    B: B.slug,
    C: C.slug,
    D: D.slug,
    E: E.slug,
    F: F.slug,
    G: G.slug,
    H: H.slug,
    Aid: A.id,
  };
});

describe('listado público (FR-001, FR-002, FR-003)', () => {
  it('solo muestra publicados con ventana vigente, los más recientes primero, con su total', async () => {
    const page = await reads().listCourses(query(), NOW());
    expect(page.items.map((c) => c.title)).toEqual([
      'Redes básicas',
      'Programación avanzada',
      'Introducción a SQL',
      'Administración de Postgres',
    ]);
    expect(page).toMatchObject({ page: 1, pageSize: 12, total: 4 });
  });

  it('cada curso trae categoría, docente, duración, precio, modalidad y valoración (FR-003)', async () => {
    const page = await reads().listCourses(query({ q: 'sql' }), NOW());
    expect(page.items[0]).toMatchObject({
      title: 'Introducción a SQL',
      category: { slug: 'bases-de-datos', name: 'Bases de Datos' },
      teacher: { name: 'María Pérez' },
      durationSeconds: 4 * 600,
      modality: 'paid',
      priceCents: 9900,
      currency: 'PEN',
      accessWindow: null,
      rating: { average: 4.7, count: 3 },
    });
  });

  it('un curso gratuito trae la ventana y el porcentaje mínimo y precio null (FR-008)', async () => {
    const [c] = (await reads().listCourses(query({ modality: 'free_limited' }), NOW())).items;
    expect(c).toMatchObject({
      title: 'Redes básicas',
      priceCents: null,
      accessWindow: { minProgressPct: 75 },
    });
    expect(c!.accessWindow!.start).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it('un curso sin reseñas tiene promedio null, no 0', async () => {
    const page = await reads().listCourses(query({ category: 'redes' }), NOW());
    expect(page.items[0]!.rating).toEqual({ average: null, count: 0 });
  });

  it('con la ventana vencida el curso gratuito sale del listado (pero sigue en su detalle)', async () => {
    expect(await titles()).not.toContain('Curso viejo gratis');
    expect((await reads().getCourse(ids['E']!))?.title).toBe('Curso viejo gratis');
  });

  it('el catálogo vacío devuelve una lista vacía, no un error', async () => {
    await h.reset();
    expect(await reads().listCourses(query(), NOW())).toEqual({
      items: [],
      page: 1,
      pageSize: 12,
      total: 0,
    });
  });
});

describe('búsqueda de texto sin tildes ni mayúsculas (FR-004)', () => {
  it.each([
    ['programacion', ['Programación avanzada']],
    ['PROGRAMACIÓN', ['Programación avanzada']],
    ['introduccion', ['Introducción a SQL']],
    ['INTRODUCCIÓN', ['Introducción a SQL']],
    ['administracion postgres', ['Administración de Postgres']],
  ])('"%s" encuentra %j', async (q, expected) => {
    expect(await titles({ q })).toEqual(expected);
  });

  it('busca también por el nombre del docente', async () => {
    expect(await titles({ q: 'maria perez' })).toEqual(['Introducción a SQL']);
    expect(await titles({ q: 'MARÍA' })).toEqual(['Introducción a SQL']);
  });

  it('busca también por la categoría', async () => {
    expect((await titles({ q: 'bases datos' })).sort()).toEqual([
      'Administración de Postgres',
      'Introducción a SQL',
    ]);
  });

  it('busca por la descripción', async () => {
    expect((await titles({ q: 'descripcion' })).length).toBe(4);
  });

  it('sin coincidencias devuelve lista vacía con total 0', async () => {
    expect(await reads().listCourses(query({ q: 'zzzzqqq' }), NOW())).toMatchObject({
      items: [],
      total: 0,
    });
  });

  it('nunca encuentra cursos no publicados, ni por título ni por categoría', async () => {
    for (const q of ['secreto', 'borrador', 'revision', 'rechazado']) {
      expect(await titles({ q }), q).toEqual([]);
    }
  });

  it('el texto con caracteres especiales es texto: no falla ni ejecuta SQL', async () => {
    for (const q of [
      "'; DROP TABLE catalog.courses; --",
      'a & b',
      '"sin cerrar',
      ':*',
      '\\',
      '(',
      '!x',
      '|',
      'a:b',
      '<->',
    ]) {
      await expect(titles({ q }), q).resolves.toBeDefined();
    }
    expect(await titles()).toHaveLength(4); // la tabla sigue intacta
  });

  it('con búsqueda ordena por relevancia: un acierto en el título gana a uno en la descripción', async () => {
    const bd = (await h.db.write.category.findFirstOrThrow({ where: { slug: 'bases-de-datos' } }))
      .id;
    await seedPublishedCourse(h, {
      title: 'Taller',
      description: 'Aprende sobre bases de datos y SQL',
      categoryId: bd,
      publishedAt: ago(0),
    });
    const found = await titles({ q: 'sql' });
    expect(found[0]).toBe('Introducción a SQL');
    expect(found).toContain('Taller');
  });
});

describe('filtros combinables (FR-005)', () => {
  it('categoría por slug', async () => {
    expect((await titles({ category: 'bases-de-datos' })).sort()).toEqual([
      'Administración de Postgres',
      'Introducción a SQL',
    ]);
    expect(await titles({ category: 'no-existe' })).toEqual([]);
  });

  it('rango de precio en céntimos; un curso gratuito cuenta como precio 0', async () => {
    expect(await titles({ minPrice: '5000', maxPrice: '10000' })).toEqual(['Introducción a SQL']);
    expect((await titles({ maxPrice: '5000' })).sort()).toEqual([
      'Administración de Postgres',
      'Redes básicas',
    ]);
    expect(await titles({ minPrice: '15000' })).toEqual(['Programación avanzada']);
  });

  it('modalidad', async () => {
    expect(await titles({ modality: 'free_limited' })).toEqual(['Redes básicas']);
    expect((await titles({ modality: 'paid' })).sort()).toEqual([
      'Administración de Postgres',
      'Introducción a SQL',
      'Programación avanzada',
    ]);
  });

  it('valoración mínima; los cursos sin reseñas no aparecen', async () => {
    expect((await titles({ minRating: '4' })).sort()).toEqual([
      'Administración de Postgres',
      'Introducción a SQL',
    ]);
    expect(await titles({ minRating: '4.5' })).toEqual(['Introducción a SQL']);
    expect(await titles({ minRating: '5' })).toEqual([]);
  });

  it('todos los filtros a la vez: el resultado cumple todos (SC-007)', async () => {
    expect(
      await titles({
        q: 'datos',
        category: 'bases-de-datos',
        maxPrice: '5000',
        modality: 'paid',
        minRating: '4',
      }),
    ).toEqual(['Administración de Postgres']);
    expect(await titles({ q: 'datos', category: 'bases-de-datos', maxPrice: '1000' })).toEqual([]);
  });
});

describe('orden y paginación (FR-006)', () => {
  it('por valoración (sin reseñas al final), precio ascendente y descendente', async () => {
    expect(await titles({ sort: 'rating' })).toEqual([
      'Introducción a SQL',
      'Administración de Postgres',
      'Programación avanzada',
      'Redes básicas',
    ]);
    expect(await titles({ sort: 'price_asc' })).toEqual([
      'Redes básicas',
      'Administración de Postgres',
      'Introducción a SQL',
      'Programación avanzada',
    ]);
    expect(await titles({ sort: 'price_desc' })).toEqual([
      'Programación avanzada',
      'Introducción a SQL',
      'Administración de Postgres',
      'Redes básicas',
    ]);
  });

  it('pagina informando siempre el total de coincidencias', async () => {
    const p1 = await reads().listCourses(query({ pageSize: '3' }), NOW());
    const p2 = await reads().listCourses(query({ pageSize: '3', page: '2' }), NOW());
    expect(p1.items).toHaveLength(3);
    expect(p2.items).toHaveLength(1);
    expect([p1.total, p2.total]).toEqual([4, 4]);
    expect([...p1.items, ...p2.items].map((c) => c.id)).toHaveLength(
      new Set([...p1.items, ...p2.items].map((c) => c.id)).size,
    );
  });

  it('una página más allá del final devuelve vacío pero con el total real', async () => {
    expect(await reads().listCourses(query({ pageSize: '2', page: '9' }), NOW())).toMatchObject({
      items: [],
      total: 4,
      page: 9,
    });
  });
});

describe('detalle (FR-007)', () => {
  it('trae descripción, docente, categoría, valoración y el temario ordenado con duraciones', async () => {
    const c = await reads().getCourse(ids['A']!);
    expect(c).toMatchObject({
      title: 'Introducción a SQL',
      description: expect.any(String),
      lessonCount: 4,
      durationSeconds: 2400,
      teacher: { name: 'María Pérez' },
      category: { slug: 'bases-de-datos' },
      rating: { average: 4.7, count: 3 },
    });
    expect(c!.sections.map((s) => s.position)).toEqual([1, 2]);
    expect(c!.sections[0]!.lessons.map((l) => [l.position, l.durationSeconds])).toEqual([
      [1, 600],
      [2, 600],
    ]);
  });

  it('borrador, en revisión, rechazado e inexistente devuelven null: ni por su slug (FR-002)', async () => {
    for (const k of ['F', 'G', 'H']) expect(await reads().getCourse(ids[k]!), k).toBeNull();
    expect(await reads().getCourse('no-existe-123456')).toBeNull();
  });
});

describe('reseñas de un curso', () => {
  it('lista las visibles, de la más reciente a la más antigua, con total y valoración', async () => {
    const id = ids['Aid']!;
    const rows = await h.db.write.review.findMany({
      where: { courseId: id },
      orderBy: { authorName: 'asc' },
    });
    for (const [i, r] of rows.entries()) {
      await h.db.write.review.update({
        where: { id: r.id },
        data: { createdAt: new Date(Date.now() - (i + 1) * 3_600_000) },
      });
    }
    await seedHiddenReview(h, id, 1);
    const page = await reads().listReviews(ids['A']!, 1, 2);
    expect(page).toMatchObject({
      page: 1,
      pageSize: 2,
      total: 3,
      rating: { average: 4.7, count: 3 },
    });
    expect(page!.items.map((r) => r.authorName)).toEqual(['Estudiante 1', 'Estudiante 2']);
    expect(page!.items.every((r) => r.comment !== 'Comentario inapropiado')).toBe(true);
    const p2 = await reads().listReviews(ids['A']!, 2, 2);
    expect(p2!.items.map((r) => r.authorName)).toEqual(['Estudiante 3']);
  });

  it('un curso no publicado o inexistente devuelve null', async () => {
    expect(await reads().listReviews(ids['F']!, 1, 12)).toBeNull();
    expect(await reads().listReviews('no-existe-123456', 1, 12)).toBeNull();
  });
});

describe('categorías', () => {
  it('las lista ordenadas por nombre', async () => {
    expect((await reads().listCategories()).map((c) => c.name)).toEqual([
      'Bases de Datos',
      'Programación',
      'Redes',
    ]);
  });
});

describe('índices (research R-04)', () => {
  it('la búsqueda de texto puede usar el índice GIN parcial', async () => {
    // Con tablas diminutas el planificador prefiere otros índices parciales. Se quitan dentro de una
    // transacción (el DDL es transaccional) que se revierte, para comprobar que el GIN es aplicable.
    const ROLLBACK = new Error('rollback');
    let plan = '';
    await h.db.write
      .$transaction(async (tx) => {
        for (const idx of [
          'courses_pub_newest_idx',
          'courses_pub_category_idx',
          'courses_pub_modality_price_idx',
          'courses_pub_rating_idx',
          'courses_status_updated_at_idx',
        ]) {
          await tx.$executeRawUnsafe(`DROP INDEX catalog.${idx}`);
        }
        await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
        const rows = await tx.$queryRawUnsafe<Array<{ 'QUERY PLAN': string }>>(
          `EXPLAIN SELECT c.id FROM catalog.courses c
            WHERE c.status = 'published'
              AND c.search_vector @@ websearch_to_tsquery('catalog.es_unaccent', 'sql')`,
        );
        plan = rows.map((r) => r['QUERY PLAN']).join('\n');
        throw ROLLBACK;
      })
      .catch((e) => {
        if (e !== ROLLBACK) throw e;
      });
    expect(plan).toMatch(/courses_pub_search_gin/);
  });

  it('los índices parciales de lectura pública existen (data-model.md)', async () => {
    const rows = await h.db.write.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'catalog' AND tablename = 'courses'`;
    expect(rows.map((r) => r.indexname)).toEqual(
      expect.arrayContaining([
        'courses_pub_search_gin',
        'courses_pub_category_idx',
        'courses_pub_modality_price_idx',
        'courses_pub_rating_idx',
        'courses_status_updated_at_idx',
        'courses_pub_newest_idx',
      ]),
    );
  });
});

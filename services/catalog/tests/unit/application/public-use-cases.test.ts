import { beforeEach, describe, expect, it } from 'vitest';
import { parseCatalogQuery } from '../../../src/domain/catalog-query.js';
import { ReadThroughCache } from '../../../src/application/use-cases/cached.js';
import {
  getCourse,
  listCategories,
  listCourses,
  listReviews,
  type PublicDeps,
} from '../../../src/application/use-cases/public/index.js';
import {
  FakeCatalogCache,
  FakeClock,
  FakeLogger,
  FakeReadModel,
  courseDetail,
  courseSummary,
} from '../../support/fakes/index.js';

let reads: FakeReadModel;
let cache: FakeCatalogCache;
let clock: FakeClock;
let deps: PublicDeps;

const q = (raw: Record<string, unknown> = {}) => {
  const r = parseCatalogQuery(raw);
  if (!r.ok) throw new Error('consulta inválida');
  return r.query;
};

beforeEach(() => {
  reads = new FakeReadModel();
  cache = new FakeCatalogCache();
  clock = new FakeClock(new Date('2026-12-15T00:00:00Z'));
  deps = {
    reads,
    clock,
    cache: new ReadThroughCache({
      cache,
      logger: new FakeLogger(),
      ttlSeconds: 300,
      random: () => 0,
      pollMs: 5,
      waitMs: 100,
    }),
  };
});

describe('listCourses', () => {
  it('devuelve la página y la caché evita la segunda consulta a la base de datos', async () => {
    const a = await listCourses(deps, q());
    const b = await listCourses(deps, q());
    expect(a.hit).toBe(false);
    expect(b.hit).toBe(true);
    expect(b.data.items).toHaveLength(1);
    expect(reads.calls.list).toBe(1);
  });

  it('consultas equivalentes (otro orden, mayúsculas, valores por defecto) comparten entrada', async () => {
    await listCourses(deps, q({ q: 'SQL', category: 'datos' }));
    const again = await listCourses(
      deps,
      q({ category: 'datos', q: ' sql ', page: '1', sort: 'relevance' }),
    );
    expect(again.hit).toBe(true);
    expect(reads.calls.list).toBe(1);
  });

  it('consultas distintas no se mezclan', async () => {
    await listCourses(deps, q({ category: 'datos' }));
    const other = await listCourses(deps, q({ category: 'redes' }));
    expect(other.hit).toBe(false);
    expect(reads.calls.list).toBe(2);
  });

  it('calcula el estado de la ventana de acceso de los cursos gratuitos con el reloj', async () => {
    reads.page.items = [
      courseSummary({
        id: 'g',
        modality: 'free_limited',
        priceCents: null,
        accessWindow: {
          start: '2026-12-01T00:00:00.000Z',
          end: '2026-12-31T00:00:00.000Z',
          minProgressPct: 80,
        },
      }),
      courseSummary({ id: 'p' }),
    ];
    const { data } = await listCourses(deps, q());
    expect(data.items[0]!.accessWindow).toMatchObject({ state: 'open', minProgressPct: 80 });
    expect(data.items[1]!.accessWindow).toBeNull();
  });

  it('un curso gratuito con la ventana ya cerrada aparece como closed', async () => {
    reads.page.items = [
      courseSummary({
        modality: 'free_limited',
        priceCents: null,
        accessWindow: {
          start: '2026-11-01T00:00:00.000Z',
          end: '2026-11-30T00:00:00.000Z',
          minProgressPct: 50,
        },
      }),
    ];
    expect((await listCourses(deps, q())).data.items[0]!.accessWindow!.state).toBe('closed');
  });

  it('una invalidación (versión nueva del listado) fuerza una consulta nueva', async () => {
    await listCourses(deps, q());
    cache.bump('courses:list:ver');
    expect((await listCourses(deps, q())).hit).toBe(false);
    expect(reads.calls.list).toBe(2);
  });
});

describe('getCourse', () => {
  it('devuelve el detalle con el temario y el estado de la ventana', async () => {
    const { data, hit } = await getCourse(deps, 'sql-basico-a1b2c3');
    expect(hit).toBe(false);
    expect(data!.sections[0]!.lessons).toHaveLength(2);
    expect(data!.lessonCount).toBe(2);
  });

  it('un curso gratuito con ventana cerrada sigue accesible por su detalle (closed)', async () => {
    reads.courses.set(
      'gratis-1',
      courseDetail({
        slug: 'gratis-1',
        modality: 'free_limited',
        priceCents: null,
        accessWindow: {
          start: '2026-11-01T00:00:00.000Z',
          end: '2026-11-30T00:00:00.000Z',
          minProgressPct: 70,
        },
      }),
    );
    const { data } = await getCourse(deps, 'gratis-1');
    expect(data!.accessWindow).toMatchObject({ state: 'closed', minProgressPct: 70 });
  });

  it('borrador, en revisión, rechazado e inexistente son indistinguibles: data null', async () => {
    // el modelo de lectura solo conoce los publicados; todo lo demás es "no existe"
    for (const slug of ['borrador-x', 'en-revision-y', 'rechazado-z', 'no-existe']) {
      expect((await getCourse(deps, slug)).data).toBeNull();
    }
  });

  it('la ausencia también se cachea (negativa) y no vuelve a consultar la base de datos', async () => {
    await getCourse(deps, 'no-existe');
    const again = await getCourse(deps, 'no-existe');
    expect(again).toEqual({ data: null, hit: true });
    expect(reads.calls.course).toBe(1);
  });

  it('publicar el curso (versión nueva del slug) hace visible el curso al instante', async () => {
    expect((await getCourse(deps, 'nuevo-1')).data).toBeNull();
    reads.courses.set('nuevo-1', courseDetail({ slug: 'nuevo-1' }));
    cache.bump('course:nuevo-1:ver');
    expect((await getCourse(deps, 'nuevo-1')).data?.slug).toBe('nuevo-1');
  });
});

describe('listReviews', () => {
  it('devuelve null si el curso no está publicado (como si no existiera)', async () => {
    expect((await listReviews(deps, 'no-existe', 1, 12)).data).toBeNull();
  });

  it('devuelve la página y la cachea por curso, página y tamaño', async () => {
    reads.reviewPages.set('sql-basico-a1b2c3', {
      items: [
        {
          id: 'r1',
          rating: 5,
          comment: 'Muy bueno',
          authorName: 'Ana',
          createdAt: '2026-12-02T00:00:00.000Z',
          editedAt: null,
        },
      ],
      page: 1,
      pageSize: 12,
      total: 1,
      rating: { average: 5, count: 1 },
    });
    const a = await listReviews(deps, 'sql-basico-a1b2c3', 1, 12);
    const b = await listReviews(deps, 'sql-basico-a1b2c3', 1, 12);
    const c = await listReviews(deps, 'sql-basico-a1b2c3', 2, 12);
    expect([a.hit, b.hit, c.hit]).toEqual([false, true, false]);
    expect(a.data!.items[0]!.comment).toBe('Muy bueno');
    expect(reads.calls.reviews).toBe(2);
  });

  it('subir la versión del curso invalida también sus reseñas', async () => {
    reads.reviewPages.set('sql-basico-a1b2c3', {
      items: [],
      page: 1,
      pageSize: 12,
      total: 0,
      rating: { average: null, count: 0 },
    });
    await listReviews(deps, 'sql-basico-a1b2c3', 1, 12);
    cache.bump('course:sql-basico-a1b2c3:ver');
    expect((await listReviews(deps, 'sql-basico-a1b2c3', 1, 12)).hit).toBe(false);
  });
});

describe('listCategories', () => {
  it('lista las categorías y las cachea', async () => {
    const a = await listCategories(deps);
    const b = await listCategories(deps);
    expect(a.data).toHaveLength(1);
    expect([a.hit, b.hit]).toEqual([false, true]);
    expect(reads.calls.categories).toBe(1);
  });
});

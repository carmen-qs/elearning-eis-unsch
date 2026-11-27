import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCategory, seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

const sql = (q: string, ...v: unknown[]) =>
  h.db.write.$queryRawUnsafe<Array<Record<string, unknown>>>(q, ...v);
const exec = (q: string, ...v: unknown[]) => h.db.write.$executeRawUnsafe(q, ...v);

async function insertCourse(over: Record<string, unknown> = {}) {
  const categoryId = (over['category_id'] as string) ?? (await seedCategory(h, {}));
  const row: Record<string, unknown> = {
    id: randomUUID(),
    slug: `c-${randomUUID().slice(0, 8)}`,
    title: 'Curso de prueba',
    description: 'Descripción',
    category_id: categoryId,
    teacher_id: randomUUID(),
    teacher_name: 'Docente',
    status: 'draft',
    modality: 'paid',
    price_cents: null as number | null,
    ...over,
  };
  await exec(
    `INSERT INTO catalog.courses (id, slug, title, description, category_id, teacher_id, teacher_name, status, modality, price_cents, access_start, access_end, min_progress_pct)
     VALUES ($1::uuid,$2,$3,$4,$5::uuid,$6::uuid,$7,$8::catalog."CourseStatus",$9::catalog."Modality",$10,$11,$12,$13)`,
    row.id,
    row.slug,
    row.title,
    row.description,
    row.category_id,
    row.teacher_id,
    row.teacher_name,
    row.status,
    row.modality,
    row.price_cents,
    row['access_start'] ?? null,
    row['access_end'] ?? null,
    row['min_progress_pct'] ?? null,
  );
  return row;
}

describe('migración inicial (data-model.md)', () => {
  it('crea el esquema catalog con todas las tablas', async () => {
    const t = await sql(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='catalog' ORDER BY 1`,
    );
    expect(t.map((r) => r['table_name'])).toEqual(
      expect.arrayContaining([
        'audit_log',
        'categories',
        'courses',
        'lessons',
        'outbox',
        'reviews',
        'sections',
        'submissions',
      ]),
    );
  });

  it('un borrador puede estar incompleto, pero un curso publicado de pago exige precio > 0', async () => {
    await insertCourse({ status: 'draft', price_cents: null });
    await expect(insertCourse({ status: 'published', price_cents: null })).rejects.toThrow(
      /check|courses_/i,
    );
    await expect(insertCourse({ status: 'published', price_cents: 0 })).rejects.toThrow();
    await expect(insertCourse({ status: 'published', price_cents: 9900 })).resolves.toBeDefined();
  });

  it('un curso gratuito exige ventana válida y porcentaje 1–100 y no tiene precio', async () => {
    const free = {
      status: 'published',
      modality: 'free_limited',
      price_cents: null,
      access_start: '2026-12-01T00:00:00Z',
      access_end: '2026-12-31T00:00:00Z',
      min_progress_pct: 80,
    };
    await expect(insertCourse(free)).resolves.toBeDefined();
    await expect(insertCourse({ ...free, access_end: '2026-11-01T00:00:00Z' })).rejects.toThrow();
    await expect(insertCourse({ ...free, min_progress_pct: 0 })).rejects.toThrow();
    await expect(insertCourse({ ...free, min_progress_pct: 101 })).rejects.toThrow();
    await expect(insertCourse({ ...free, price_cents: 100 })).rejects.toThrow();
  });

  it('rating_avg es una columna generada a partir de rating_sum y rating_count', async () => {
    const c = await insertCourse({ status: 'published', price_cents: 5000 });
    expect(
      (await sql(`SELECT rating_avg FROM catalog.courses WHERE id=$1::uuid`, c.id))[0]![
        'rating_avg'
      ],
    ).toBeNull();
    await exec(
      `UPDATE catalog.courses SET rating_sum = rating_sum + 9, rating_count = rating_count + 2 WHERE id=$1::uuid`,
      c.id,
    );
    const avg = (
      await sql(`SELECT rating_avg::float8 AS a FROM catalog.courses WHERE id=$1::uuid`, c.id)
    )[0]!['a'];
    expect(avg).toBeCloseTo(4.5, 3);
    await expect(
      exec(`UPDATE catalog.courses SET rating_avg = 3 WHERE id=$1::uuid`, c.id),
    ).rejects.toThrow();
  });

  it('la búsqueda en español ignora mayúsculas y tildes y usa pesos (título > descripción)', async () => {
    const cat = await seedCategory(h, { name: 'Bases de Datos' });
    await insertCourse({
      category_id: cat,
      title: 'Introducción a la programación',
      description: 'Algoritmos',
      teacher_name: 'María Pérez',
    });
    await insertCourse({
      category_id: cat,
      title: 'Algoritmos',
      description: 'Una introducción a la programación',
    });
    const find = async (q: string) =>
      (await sql(
        `SELECT title, ts_rank_cd(search_vector, websearch_to_tsquery('catalog.es_unaccent', $1)) AS r
         FROM catalog.courses WHERE search_vector @@ websearch_to_tsquery('catalog.es_unaccent', $1) ORDER BY r DESC`,
        q,
      )) as Array<{ title: string; r: number }>;
    expect((await find('PROGRAMACION')).map((r) => r.title)).toEqual([
      'Introducción a la programación',
      'Algoritmos',
    ]);
    expect(await find('maria perez')).toHaveLength(1); // docente
    expect(await find('bases datos')).toHaveLength(2); // categoría
    expect(await find("'; DROP TABLE catalog.courses; --")).toHaveLength(0); // texto, no SQL
  });

  it('renombrar una categoría recalcula el vector de sus cursos', async () => {
    const cat = await seedCategory(h, { name: 'Redes' });
    await insertCourse({ category_id: cat, title: 'Curso X' });
    await exec(`UPDATE catalog.categories SET name = 'Ciberseguridad' WHERE id=$1::uuid`, cat);
    const r = await sql(
      `SELECT 1 FROM catalog.courses WHERE search_vector @@ websearch_to_tsquery('catalog.es_unaccent','ciberseguridad')`,
    );
    expect(r).toHaveLength(1);
  });

  it('solo puede haber un envío pendiente por curso (índice único parcial)', async () => {
    const c = await insertCourse({ status: 'published', price_cents: 5000 });
    const ins = (status: string, id = randomUUID()) =>
      exec(
        `INSERT INTO catalog.submissions (id, course_id, kind, status, submitted_by) VALUES ($1::uuid,$2::uuid,'change'::catalog."SubmissionKind",$3::catalog."SubmissionStatus",$4::uuid)`,
        id,
        c.id,
        status,
        randomUUID(),
      );
    await ins('pending');
    await expect(ins('pending')).rejects.toThrow(/unique|duplicate/i);
    await expect(ins('approved')).resolves.toBeDefined();
    await expect(ins('approved')).resolves.toBeDefined();
  });

  it('un rechazo exige motivo no vacío', async () => {
    const c = await insertCourse({ status: 'in_review', price_cents: 5000 });
    const ins = (reason: string | null) =>
      exec(
        `INSERT INTO catalog.submissions (id, course_id, kind, status, submitted_by, reason) VALUES ($1::uuid,$2::uuid,'initial'::catalog."SubmissionKind",'rejected'::catalog."SubmissionStatus",$3::uuid,$4)`,
        randomUUID(),
        c.id,
        randomUUID(),
        reason,
      );
    await expect(ins(null)).rejects.toThrow();
    await expect(ins('   ')).rejects.toThrow();
    await expect(ins('Falta contenido')).resolves.toBeDefined();
  });

  it('las reseñas: una por estudiante y curso, valoración 1–5, comentario no vacío y motivo al ocultar', async () => {
    const { id: courseId } = await seedPublishedCourse(h, {});
    const student = randomUUID();
    const ins = (
      over: { rating?: number; comment?: string; student?: string; hidden?: string | null } = {},
    ) =>
      exec(
        `INSERT INTO catalog.reviews (id, course_id, student_id, author_name, rating, comment, hidden_at, hidden_by, hidden_reason)
         VALUES ($1::uuid,$2::uuid,$3::uuid,'Ana',$4,$5,$6,$7,$8)`,
        randomUUID(),
        courseId,
        over.student ?? student,
        over.rating ?? 5,
        over.comment ?? 'Muy bueno',
        over.hidden === undefined ? null : new Date(),
        over.hidden === undefined ? null : randomUUID(),
        over.hidden ?? null,
      );
    await ins();
    await expect(ins()).rejects.toThrow(/unique|duplicate/i);
    await expect(ins({ student: randomUUID(), rating: 0 })).rejects.toThrow();
    await expect(ins({ student: randomUUID(), rating: 6 })).rejects.toThrow();
    await expect(ins({ student: randomUUID(), comment: '   ' })).rejects.toThrow();
    await expect(ins({ student: randomUUID(), comment: 'x'.repeat(2001) })).rejects.toThrow();
    await expect(ins({ student: randomUUID(), hidden: null })).rejects.toThrow(); // oculta sin motivo
    await expect(
      ins({ student: randomUUID(), hidden: 'Lenguaje ofensivo' }),
    ).resolves.toBeDefined();
  });

  it('las posiciones del temario se pueden reordenar dentro de una transacción (únicos deferrables)', async () => {
    const { id: courseId } = await seedPublishedCourse(h, { sections: 2 });
    await h.db.write.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `UPDATE catalog.sections SET position = 3 - position WHERE course_id = $1::uuid`,
        courseId,
      );
    });
    const pos = await sql(
      `SELECT title, position FROM catalog.sections WHERE course_id=$1::uuid ORDER BY position`,
      courseId,
    );
    expect(pos.map((p) => p['position'])).toEqual([1, 2]);
  });

  it('el título del curso admite hasta 160 caracteres y la descripción de categoría 300', async () => {
    await expect(insertCourse({ title: 'x'.repeat(161) })).rejects.toThrow();
    await expect(insertCourse({ title: 'x'.repeat(160) })).resolves.toBeDefined();
    await expect(seedCategory(h, { description: 'x'.repeat(301) })).rejects.toThrow();
  });

  it('la tabla outbox tiene el índice parcial de filas pendientes', async () => {
    const idx = await sql(
      `SELECT indexdef FROM pg_indexes WHERE schemaname='catalog' AND tablename='outbox'`,
    );
    expect(idx.some((i) => /processed_at IS NULL/i.test(String(i['indexdef'])))).toBe(true);
  });
});

// Siembra cursos publicados (con temario y reseñas) para el escenario de carga tests/load/catalog-read.js.
// Uso: ALLOW_LOAD_SEED=true DIRECT_URL=postgresql://... node services/catalog/scripts/seed-load-courses.mjs [cantidad]
// SOLO para entornos de prueba: los cursos son "carga-<n>" y no pasan por la revisión de la Dirección.
// Es idempotente (ON CONFLICT por slug). Después, para verlos de inmediato en el catálogo:
//   redis-cli INCR courses:list:ver
import pg from 'pg';

if (process.env.ALLOW_LOAD_SEED !== 'true') {
  console.error('Este script inserta cursos publicados sin revisión: solo para pruebas de carga.');
  console.error('Confirma con ALLOW_LOAD_SEED=true.');
  process.exit(1);
}
const url = process.env.DIRECT_URL;
const count = Number(process.argv[2] ?? 200);
if (!url) {
  console.error('Define DIRECT_URL (conexión directa a Postgres).');
  process.exit(1);
}
if (!Number.isInteger(count) || count < 1) {
  console.error('La cantidad debe ser un entero positivo.');
  process.exit(1);
}

const TOPICS = [
  'SQL',
  'Python',
  'Redes',
  'Linux',
  'Seguridad',
  'Algoritmos',
  'Java',
  'Datos',
  'Web',
  'Cloud',
];

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query('BEGIN');

  // Categorías mínimas (idempotente): no depende de haber ejecutado seed-categories.mjs.
  await client.query(
    `INSERT INTO catalog.categories (id, slug, name, description)
     VALUES (gen_random_uuid(), 'carga-general', 'Carga general', 'Categoría de pruebas de carga')
     ON CONFLICT (slug) DO NOTHING`,
  );
  const { rows: cats } = await client.query('SELECT id FROM catalog.categories ORDER BY slug');

  // Cursos: 70 % de pago, 30 % gratuitos con ventana vigente; fechas de publicación escalonadas.
  await client.query(
    `INSERT INTO catalog.courses
       (id, slug, title, description, category_id, teacher_id, teacher_name, status, modality,
        price_cents, access_start, access_end, min_progress_pct, published_at,
        duration_seconds, lesson_count)
     SELECT gen_random_uuid(), 'carga-' || i,
            ($1::text[])[1 + (i % $2::int)] || ' en la práctica ' || i,
            'Curso de carga número ' || i || '. Aprende ' || ($1::text[])[1 + (i % $2::int)] || ' paso a paso.',
            ($3::uuid[])[1 + (i % $4::int)], gen_random_uuid(), 'Docente ' || (i % 20),
            'published',
            CASE WHEN i % 10 < 3 THEN 'free_limited' ELSE 'paid' END::catalog."Modality",
            CASE WHEN i % 10 < 3 THEN NULL ELSE 4900 + (i % 10) * 1000 END,
            CASE WHEN i % 10 < 3 THEN now() - interval '1 day' END,
            CASE WHEN i % 10 < 3 THEN now() + interval '180 days' END,
            CASE WHEN i % 10 < 3 THEN 80 END,
            now() - (i || ' hours')::interval,
            3 * 3 * 600, 9
       FROM generate_series(0, $5::int - 1) AS i
     ON CONFLICT (slug) DO NOTHING`,
    [TOPICS, TOPICS.length, cats.map((c) => c.id), cats.length, count],
  );

  // Temario (3 secciones × 3 clases) solo para los cursos sembrados que aún no lo tienen.
  await client.query(
    `INSERT INTO catalog.sections (id, course_id, title, position)
     SELECT gen_random_uuid(), c.id, 'Sección ' || s, s
       FROM catalog.courses c CROSS JOIN generate_series(1, 3) AS s
      WHERE c.slug LIKE 'carga-%'
        AND NOT EXISTS (SELECT 1 FROM catalog.sections x WHERE x.course_id = c.id)`,
  );
  await client.query(
    `INSERT INTO catalog.lessons (id, section_id, course_id, title, duration_seconds, position)
     SELECT gen_random_uuid(), s.id, s.course_id, 'Clase ' || s.position || '.' || l, 600, l
       FROM catalog.sections s
       JOIN catalog.courses c ON c.id = s.course_id AND c.slug LIKE 'carga-%'
      CROSS JOIN generate_series(1, 3) AS l
      WHERE NOT EXISTS (SELECT 1 FROM catalog.lessons x WHERE x.section_id = s.id)`,
  );

  // Reseñas: 0 a 4 por curso sembrado sin reseñas; luego se recalcula la valoración desnormalizada.
  await client.query(
    `INSERT INTO catalog.reviews (id, course_id, student_id, author_name, rating, comment, created_at)
     SELECT gen_random_uuid(), c.id, gen_random_uuid(), 'Estudiante ' || r,
            3 + ((abs(hashtext(c.slug)) + r) % 3), 'Reseña de carga ' || r,
            now() - (r || ' hours')::interval
       FROM catalog.courses c
       CROSS JOIN generate_series(1, 4) AS r
      WHERE c.slug LIKE 'carga-%'
        AND r <= abs(hashtext(c.slug)) % 5
        AND NOT EXISTS (SELECT 1 FROM catalog.reviews x WHERE x.course_id = c.id)`,
  );
  await client.query(
    `UPDATE catalog.courses c
        SET rating_sum = COALESCE((SELECT sum(rating) FROM catalog.reviews r WHERE r.course_id = c.id AND r.hidden_at IS NULL), 0),
            rating_count = (SELECT count(*) FROM catalog.reviews r WHERE r.course_id = c.id AND r.hidden_at IS NULL)
      WHERE c.slug LIKE 'carga-%'`,
  );

  const { rows } = await client.query(
    `SELECT count(*)::int AS n FROM catalog.courses WHERE slug LIKE 'carga-%'`,
  );
  await client.query('COMMIT');
  console.log(`Cursos de carga en la base de datos: ${rows[0].n}`);
  console.log('Para verlos ya en el catálogo: redis-cli INCR courses:list:ver');
} catch (err) {
  await client.query('ROLLBACK');
  throw err;
} finally {
  await client.end();
}

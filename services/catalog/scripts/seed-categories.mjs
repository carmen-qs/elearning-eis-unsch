// Siembra la lista inicial de categorías de la Escuela (idempotente: se puede ejecutar varias veces).
// Uso: DIRECT_URL=postgresql://... node services/catalog/scripts/seed-categories.mjs
// Las categorías las administra después la Dirección por la API (POST/PUT /categories).
import pg from 'pg';

const CATEGORIES = [
  ['programacion', 'Programación', 'Fundamentos y lenguajes de programación'],
  ['bases-de-datos', 'Bases de datos', 'Modelado, SQL y administración de datos'],
  [
    'ingenieria-de-software',
    'Ingeniería de software',
    'Requisitos, diseño, pruebas y mantenimiento',
  ],
  ['redes-y-comunicaciones', 'Redes y comunicaciones', 'Redes de computadoras y protocolos'],
  ['sistemas-operativos', 'Sistemas operativos', 'Procesos, memoria y administración de sistemas'],
  [
    'seguridad-informatica',
    'Seguridad informática',
    'Seguridad de la información y ciberseguridad',
  ],
  [
    'inteligencia-artificial',
    'Inteligencia artificial',
    'Aprendizaje automático y ciencia de datos',
  ],
  ['matematica-y-estadistica', 'Matemática y estadística', 'Matemática aplicada a la ingeniería'],
  [
    'gestion-de-proyectos-ti',
    'Gestión de proyectos de TI',
    'Planificación y gestión de proyectos de software',
  ],
];

const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('Define DIRECT_URL (o DATABASE_URL) para sembrar las categorías.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  let created = 0;
  for (const [slug, name, description] of CATEGORIES) {
    const res = await client.query(
      `INSERT INTO catalog.categories (id, slug, name, description)
       VALUES (gen_random_uuid(), $1, $2, $3)
       ON CONFLICT (slug) DO NOTHING`,
      [slug, name, description],
    );
    created += res.rowCount ?? 0;
  }
  console.log(`Categorías nuevas: ${created} de ${CATEGORIES.length}`);
} finally {
  await client.end();
}

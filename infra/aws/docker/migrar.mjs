// Entrada de la imagen migrator (spec 013, research.md R16): extensión pgvector, `prisma migrate deploy` de los
// 7 servicios (idempotente) y semillas idempotentes de categorías. Necesita DIRECT_URL. Nunca imprime la URL.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

// pnpm no eleva `pg` a la raíz: se toma la misma versión que usa catalog.
const pg = createRequire(new URL('../../../services/catalog/package.json', import.meta.url))('pg');

const SERVICIOS = [
  'auth',
  'catalog',
  'purchase',
  'progress',
  'certificate',
  'ai-assistant',
  'notification-worker',
];

const url = process.env.DIRECT_URL;
if (!url) {
  console.error('Falta DIRECT_URL');
  process.exit(1);
}

// RDS exige TLS. Prisma usa `sslmode=require` (cifra sin validar la CA); `pg` trata `require` como verify-full
// y la CA de RDS no está en el almacén de Node, así que para `pg` se usa el equivalente `no-verify`.
const pgUrl = url.replace(/sslmode=require/, 'sslmode=no-verify');
const client = new pg.Client({ connectionString: pgUrl });
await client.connect();
await client.query('CREATE EXTENSION IF NOT EXISTS vector');
await client.end();
console.log('pgvector: listo');

for (const s of SERVICIOS) {
  console.log(`migraciones: ${s}`);
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: `services/${s}`,
    env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url },
    stdio: 'inherit',
  });
}

execFileSync('node', ['scripts/seed-categories.mjs'], {
  cwd: 'services/catalog',
  env: { ...process.env, DIRECT_URL: pgUrl },
  stdio: 'inherit',
});
console.log('migraciones y semillas: listas');

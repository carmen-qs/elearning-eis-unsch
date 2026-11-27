import { defineConfig } from 'prisma/config';

// Las migraciones usan la conexión directa (DIRECT_URL); la aplicación usa PgBouncer (DATABASE_URL).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env['DIRECT_URL'] ?? process.env['DATABASE_URL'] ?? '' },
});

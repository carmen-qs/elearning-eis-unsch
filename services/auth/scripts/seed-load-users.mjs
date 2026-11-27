// Crea cuentas de prueba de carga (verificadas, con la misma contraseña) para tests/load.
// Uso: DIRECT_URL=postgresql://... node services/auth/scripts/seed-load-users.mjs [cantidad]
// Solo para entornos de prueba: las cuentas son load0@load.test ... y comparten contraseña.
import argon2 from 'argon2';
import pg from 'pg';

const url = process.env.DIRECT_URL;
const count = Number(process.argv[2] ?? 5000);
const password = process.env.LOAD_PASSWORD ?? 'clave-de-carga-1';
if (!url) throw new Error('Define DIRECT_URL (conexión directa a Postgres)');
if (!Number.isInteger(count) || count < 1)
  throw new Error('La cantidad debe ser un entero positivo');

// Un solo hash para todas las cuentas: sembrar miles de cuentas no debe costar miles de argon2.
const hash = await argon2.hash(password, {
  type: argon2.argon2id,
  memoryCost: Number(process.env.ARGON2_MEMORY_KIB ?? 19456),
  timeCost: Number(process.env.ARGON2_TIME_COST ?? 2),
  parallelism: Number(process.env.ARGON2_PARALLELISM ?? 1),
});

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const res = await client.query(
    `INSERT INTO auth.users (id, name, email, password_hash, role, email_verified_at, updated_at)
     SELECT gen_random_uuid(), 'Carga ' || i, 'load' || i || '@load.test', $1, 'student', now(), now()
     FROM generate_series(0, $2::int - 1) AS i
     ON CONFLICT (email) DO NOTHING`,
    [hash, count],
  );
  console.log(`${res.rowCount} cuentas nuevas (de ${count} pedidas); contraseña: ${password}`);
} finally {
  await client.end();
}

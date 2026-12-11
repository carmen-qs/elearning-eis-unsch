// Re-ingesta las transcripciones de todas las clases con video (spec 013, `elearning.sh ingestar`). Se ejecuta como
// tarea de una vez con la imagen de ai-assistant: lee los UID de video del esquema `catalog` y llama a
// POST /internal/ingest del servicio, una clase a la vez. Necesita DATABASE_URL, INTERNAL_API_TOKEN y
// AI_ASSISTANT_URL. No imprime credenciales.
import pg from 'pg';

const { DATABASE_URL, INTERNAL_API_TOKEN, AI_ASSISTANT_URL } = process.env;
if (!DATABASE_URL || !INTERNAL_API_TOKEN || !AI_ASSISTANT_URL) {
  console.error('Faltan DATABASE_URL, INTERNAL_API_TOKEN o AI_ASSISTANT_URL');
  process.exit(1);
}

const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
const { rows } = await db.query(
  'SELECT DISTINCT stream_video_uid AS uid FROM catalog.lessons WHERE stream_video_uid IS NOT NULL ORDER BY 1',
);
await db.end();

let fallos = 0;
for (const { uid } of rows) {
  const res = await fetch(`${AI_ASSISTANT_URL}/internal/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': INTERNAL_API_TOKEN },
    body: JSON.stringify({ videoUid: uid }),
  });
  const body = res.ok ? await res.json() : { status: `HTTP ${res.status}` };
  if (!res.ok) fallos += 1;
  console.log(`${uid}: ${body.status}`);
}
console.log(`clases: ${rows.length}, con error: ${fallos}`);
process.exit(fallos > 0 ? 1 : 0);

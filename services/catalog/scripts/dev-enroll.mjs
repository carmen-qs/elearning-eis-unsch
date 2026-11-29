// Desarrollo: inscribe a una cuenta en un curso para probar reseñas y la regla de "no borrar clases
// con inscritos" mientras no exista el módulo de compra. Usa el mismo Redis que el servicio.
// Uso: REDIS_URL=redis://localhost:6379 node services/catalog/scripts/dev-enroll.mjs <courseId> <userId>
import { createRedisClient } from '@eis/shared';

const [courseId, userId] = process.argv.slice(2);
if (!courseId || !userId) {
  console.error('Uso: node scripts/dev-enroll.mjs <courseId> <userId>');
  process.exit(1);
}
const redis = createRedisClient(process.env.REDIS_URL);
try {
  const added = await redis.sadd(`catalog:dev:enrolled:${courseId}`, userId);
  console.log(added === 1 ? 'Inscripción registrada' : 'Ya estaba inscrito');
} finally {
  redis.disconnect();
}

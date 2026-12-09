#!/usr/bin/env bash
# Prueba de humo de la imagen Docker de un servicio: la construye, arranca el contenedor con la
# infraestructura mínima (postgres, pgbouncer, redis) y comprueba que responde GET /health.
# Detecta dependencias de ejecución que estén solo en devDependencies (el contenedor de producción
# se construye con `pnpm deploy --prod` y no las trae).
#
# Uso: infra/scripts/smoke-image.sh <auth|catalog|purchase|progress|certificate|ai-assistant|notification-worker|web>
# Los puertos de postgres/pgbouncer/redis se publican en el host: apaga `pnpm infra:up` si chocan.
# Variables: SMOKE_TIMEOUT (segundos para responder, 90 por defecto), SMOKE_KEEP=1 (no apagar al terminar).
set -euo pipefail

svc="${1:?Indica el servicio (auth, catalog, purchase, progress, certificate, ai-assistant, notification-worker, web) o una imagen del demo en AWS (ai-assistant-sin-red, aws)}"
timeout="${SMOKE_TIMEOUT:-90}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

# ai-assistant SIN red de salida (spec 013, FR-014): el modelo de embeddings debe venir dentro de la imagen.
if [ "$svc" = "ai-assistant-sin-red" ]; then
  img="eis-smoke/ai-assistant:local"
  echo "==> [ai-assistant] construyendo la imagen"
  docker build -q -f services/ai-assistant/Dockerfile -t "$img" . >/dev/null
  echo "==> [ai-assistant] embedding sin red (--network none)"
  docker run --rm --network none "$img" node --input-type=module -e "
    import { TransformersEmbeddingProvider } from './dist/infrastructure/ai/transformers-embeddings.js';
    const p = new TransformersEmbeddingProvider({ model: 'Xenova/multilingual-e5-small', cacheDir: process.env.EMBEDDING_CACHE_DIR });
    const v = await p.embedQuery('¿Qué es un algoritmo?');
    if (v.length !== 384) { console.error('dimensiones: ' + v.length); process.exit(1); }
    console.log('OK: 384 dimensiones sin red');"
  exit 0
fi

# Imágenes propias del demo en AWS: se construyen EN SECUENCIA y se comprueba lo básico de cada una.
if [ "$svc" = "aws" ]; then
  for img in gateway pgbouncer migrator; do
    echo "==> [$img] construyendo la imagen"
    docker build -q -f "infra/aws/docker/$img.Dockerfile" -t "eis-smoke/$img:local" . >/dev/null
  done
  echo "==> [gateway] configuración de nginx"
  docker run --rm --add-host auth.elearning.internal:127.0.0.1 eis-smoke/gateway:local nginx -t
  echo "==> [migrator] dependencias de Prisma presentes"
  docker run --rm eis-smoke/migrator:local sh -c 'cd services/catalog && pnpm exec prisma --version >/dev/null && echo OK'
  echo "==> [pgbouncer] versión"
  docker run --rm --entrypoint pgbouncer eis-smoke/pgbouncer:local --version
  exit 0
fi

# Entorno desechable: solo las claves JWT de desarrollo que exige auth. Nada de esto se versiona.
envfile="$(mktemp)"
node services/auth/scripts/generate-dev-keys.mjs > "$envfile"
{ echo "NGINX_TEMPLATE=apps"; echo "INTERNAL_API_TOKEN=$(node -e "console.log(require('node:crypto').randomBytes(16).toString('hex'))")"; } >> "$envfile"

# Proyecto propio: `down -v` nunca toca los volúmenes del entorno de desarrollo (eis-unsch).
dc() { docker compose -p "eis-smoke-$svc" --env-file "$envfile" -f infra/docker-compose.yml --profile apps "$@"; }
cleanup() {
  # `down` necesita el archivo de entorno: bórralo después.
  if [ "${SMOKE_KEEP:-0}" != "1" ]; then dc down -v --remove-orphans >/dev/null 2>&1 || true; fi
  rm -f "$envfile"
}
trap cleanup EXIT

# La web no tiene /health: se comprueba una página pública estática.
path="/health"
[ "$svc" = "web" ] && path="/ingresar"

echo "==> [$svc] construyendo la imagen"
dc build "$svc"

echo "==> [$svc] arrancando el contenedor"
dc up -d "$svc"

probe="fetch('http://127.0.0.1:'+process.env.PORT+'$path').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"
deadline=$((SECONDS + timeout))
until dc exec -T "$svc" node -e "$probe" >/dev/null 2>&1; do
  state="$(dc ps --all --format '{{.State}}' "$svc" | head -n1)"
  if [ "$state" != "running" ] || [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::[$svc] no respondió $path (estado: ${state:-desconocido})" >&2
    dc logs --no-color --tail 60 "$svc" >&2 || true
    exit 1
  fi
  sleep 2
done
echo "==> [$svc] OK: GET $path responde 2xx"

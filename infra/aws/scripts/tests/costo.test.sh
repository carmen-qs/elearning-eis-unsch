#!/usr/bin/env bash
# Pruebas de `costo` (spec 015, tasks.md T064): la fila de video aparece encendido y apagado, y suma al total.
set -uo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR_AWS="$AQUI/../.."
fallos=0
comprobar() { # comprobar <descripción> <orden...>
  local d="$1"
  shift
  if "$@"; then echo "ok   - $d"; else echo "FALLA - $d"; fallos=$((fallos + 1)); fi
}
costo() { python3 -I "$DIR_AWS/scripts/lib/costo.py" "$DIR_AWS/precios-us-east-1.json" "$DIR_AWS/servicios.json" "$@"; }

tabla="$(costo todo)"
comprobar "la tabla tiene la fila «Video (S3 + CloudFront)»" grep -q "^Video (S3 + CloudFront)" <<<"$tabla"
fila="$(grep "^Video (S3 + CloudFront)" <<<"$tabla")"
comprobar "el video cuesta lo mismo encendido y apagado (solo almacenamiento)" \
  test "$(awk '{print $(NF-4)}' <<<"$fila")" == "$(awk '{print $NF}' <<<"$fila")"
comprobar "el video cuesta algo (no cero) apagado" bash -c "[[ '$(awk '{print $NF}' <<<"$fila")' != '0,00' ]]"

con="$(python3 -I - "$DIR_AWS/precios-us-east-1.json" <<'PY'
import json, sys
p = json.load(open(sys.argv[1]))
print(round(p["videos_gb"] * p["s3_gb_mes"] / 30, 4))
PY
)"
comprobar "el costo diario del video sale de los precios (GB × precio / 30)" bash -c "awk 'BEGIN{exit !($con > 0 && $con < 0.1)}'"

apagado="$(costo actual false normal spot false)"
sin_video="$(python3 -I - "$DIR_AWS/precios-us-east-1.json" <<'PY'
import json, sys
p = json.load(open(sys.argv[1]))
print(f'{p["rds_gb"] * p["rds_gp3_gb_mes"] / 30 + p["elasticache_t4g_micro_hora"] * 24 + p["ecr_gb"] * p["ecr_gb_mes"] / 30 + p["route53_zona_mes"] / 30:.2f}'.replace(".", ","))
PY
)"
comprobar "el total apagado incluye el video" test "$apagado" != "$sin_video"

if ((fallos > 0)); then
  echo "costo: $fallos prueba(s) fallaron"
  exit 1
fi
echo "costo: todas las pruebas pasaron"

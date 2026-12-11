#!/usr/bin/env bash
# Pruebas de `elearning.sh humo` (tasks.md T031; data-model.md §6) con `curl` y `aws` simulados: no toca la nube.
set -uo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="$AQUI/../elearning.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fallos=0
mkdir -p "$TMP/bin" "$TMP/evid"

# `aws` simulado: identidad válida, etiqueta y configuración; notification-worker con 1 tarea en marcha.
cat >"$TMP/bin/aws" <<'EOS'
#!/usr/bin/env bash
case "$*" in
  *"sts get-caller-identity"*"Account"*) echo "123456789012" ;;
  *"sts get-caller-identity"*) echo "arn:aws:iam::123456789012:user/elearning-deployer" ;;
  *"image_tag"*) echo "abc1234def56" ;;
  *"ssm get-parameter"*) echo '{"encendido": true, "nivel": "normal", "capacidad": "spot", "apagado_borra_redis": false}' ;;
  *"describe-services"*) echo "1" ;;
  *) echo "{}" ;;
esac
EOS
# `curl` simulado: el modo lo decide $MODO_CURL (ok | bucle | caido). Imprime "<código> <ms>" como -w.
cat >"$TMP/bin/curl" <<'EOS'
#!/usr/bin/env bash
salida="" url=""
while (($#)); do
  case "$1" in
    -o) salida="$2"; shift ;;
    http*) url="$1" ;;
  esac
  shift
done
cuerpo='{"status":"ok"}'
codigo=200
case "$url" in
  */api/catalog/courses*) cuerpo='{"items":[{"slug":"algoritmos"}],"total":1}' ;;
  */api/auth/login) cuerpo='{"accessToken":"eyJ.simulado","user":{"role":"director"}}' ;;
esac
if [[ "$MODO_CURL" == "bucle" && "$url" == */ ]]; then exit 47; fi
if [[ "$MODO_CURL" == "caido" && "$url" == */api/purchase/health ]]; then codigo=502; cuerpo='bad gateway'; fi
[[ -n "$salida" ]] && printf '%s' "$cuerpo" >"$salida"
printf '%s 0.123' "$codigo"
EOS
chmod +x "$TMP/bin/aws" "$TMP/bin/curl"

correr() { # correr <modo>
  env -i HOME="$TMP" PATH="$TMP/bin:/usr/bin:/bin" MODO_CURL="$1" HUMO_SALIDA="$TMP/evid/humo.json" \
    HUMO_SIN_LOGIN=1 ELEARNING_SIN_EVIDENCIAS=1 bash "$CLI" humo >/dev/null 2>&1
}

comprobar() { # comprobar <descripción> <orden...> (la orden termina con 0 si se cumple)
  local d="$1"
  shift
  if "$@"; then echo "ok   - $d"; else echo "FALLA - $d"; fallos=$((fallos + 1)); fi
}
contiene() { [[ "$1" == *"$2"* ]]; }

campo() { python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2], {"d": d}))' "$TMP/evid/humo.json" "$1"; }

correr ok
comprobar "todo en verde termina con 0" test $? -eq 0
comprobar "JSON con image_tag y nivel" test "$(campo 'd["image_tag"]+"/"+d["nivel"]')" = "abc1234def56/normal"
comprobar "cada flujo con ok y ms" test "$(campo 'all(isinstance(r["ok"], bool) and isinstance(r["ms"], int) for r in d["resultados"])')" = True
comprobar "aprobados == total" test "$(campo 'd["aprobados"] == d["total"]')" = True

correr bucle
comprobar "un bucle de 301 hace fallar el humo" test $? -ne 0
comprobar "el bucle se reporta como tal" contiene "$(campo '[r["detalle"] for r in d["resultados"] if r["flujo"] == "https"][0]')" bucle

correr caido
comprobar "un servicio caído hace fallar el humo" test $? -ne 0
comprobar "el JSON nombra el servicio caído" contiene "$(campo '[r["detalle"] for r in d["resultados"] if r["flujo"] == "salud"][0]')" purchase

if ((fallos == 0)); then echo "humo: todas las pruebas pasaron"; else echo "humo: $fallos pruebas fallaron"; exit 1; fi

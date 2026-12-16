#!/usr/bin/env bash
# Pruebas de `llave-video` (spec 015, tasks.md T061; contracts/ops-cli-terraform.md) con `aws` simulado: no toca la
# nube. La llave RSA sí se genera de verdad (openssl) en un directorio temporal privado.
set -uo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="$AQUI/../elearning.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fallos=0
mkdir -p "$TMP/bin" "$TMP/ssm" "$TMP/tmpdir"

# `aws` simulado: guarda los parámetros de SSM en archivos y copia el contenido de `file://` (como hace la CLI real).
cat >"$TMP/bin/aws" <<'EOS'
#!/usr/bin/env bash
echo "aws $*" >>"$ESTADO/llamadas"
nombre=""; valor=""; tipo=""
args=("$@")
for ((i = 0; i < ${#args[@]}; i++)); do
  case "${args[i]}" in
    --name) nombre="${args[i + 1]}" ;;
    --value) valor="${args[i + 1]}" ;;
    --type) tipo="${args[i + 1]}" ;;
  esac
done
archivo="$ESTADO/ssm/$(echo "$nombre" | tr '/' '_')"
case "$*" in
  *"sts get-caller-identity"*"Account"*) echo "123456789012" ;;
  *"sts get-caller-identity"*) echo "arn:aws:iam::123456789012:user/elearning-deployer" ;;
  *"ssm get-parameter"*)
    [[ -f "$archivo" ]] || { echo "ParameterNotFound" >&2; exit 254; }
    cat "$archivo" ;;
  *"ssm put-parameter"*)
    if [[ "$valor" == file://* ]]; then
      ruta="${valor#file://}"
      [[ -f "$ruta" ]] || { echo "no existe $ruta" >&2; exit 255; }
      cp "$ruta" "$archivo"
      echo "$ruta" >>"$ESTADO/rutas"
    else
      printf '%s' "$valor" >"$archivo"
    fi
    echo "$tipo" >"$archivo.tipo" ;;
  *) echo "{}" ;;
esac
EOS
chmod +x "$TMP/bin/aws"

correr() { # correr args del CLI
  : >"$TMP/llamadas"
  env -i HOME="$TMP" PATH="$TMP/bin:/usr/bin:/bin" ESTADO="$TMP" TMPDIR="$TMP/tmpdir" ELEARNING_SIN_EVIDENCIAS=1 \
    bash "$CLI" "$@" </dev/null >"$TMP/salida" 2>&1
}

comprobar() { # comprobar <descripción> <orden...>
  local d="$1"
  shift
  if "$@"; then echo "ok   - $d"; else echo "FALLA - $d"; sed "s/^/        /" "$TMP/salida" | tail -n 12; fallos=$((fallos + 1)); fi
}

PRIV="$TMP/ssm/_elearning_demo_secretos_CLOUDFRONT_PRIVATE_KEY"
PUB="$TMP/ssm/_elearning_demo_video_llave-publica"

correr llave-video
comprobar "llave-video termina con 0" test $? -eq 0
comprobar "sube la llave privada" test -s "$PRIV"
comprobar "la privada es SecureString" grep -qx SecureString "$PRIV.tipo"
comprobar "la privada es una llave PEM RSA" grep -q "BEGIN PRIVATE KEY" "$PRIV"
comprobar "sube la pública como String" grep -qx String "$PUB.tipo"
comprobar "la pública es PEM" grep -q "BEGIN PUBLIC KEY" "$PUB"
comprobar "pública y privada son del mismo par" \
  bash -c "cmp -s <(openssl pkey -in '$PRIV' -pubout) '$PUB'"
comprobar "la privada viaja por file://, nunca en la línea de órdenes" \
  bash -c "grep 'CLOUDFRONT_PRIVATE_KEY' '$TMP/llamadas' | grep -q 'file://' && ! grep -q 'BEGIN PRIVATE KEY' '$TMP/llamadas'"
comprobar "no imprime la llave" bash -c "! grep -q 'BEGIN PRIVATE KEY\|MII' '$TMP/salida'"
comprobar "muestra prefijo y longitud" grep -q "longitud" "$TMP/salida"
comprobar "borra los temporales" bash -c "while read -r r; do [[ ! -e \"\$r\" ]] || exit 1; done <'$TMP/rutas'; [[ -z \"\$(ls -A '$TMP/tmpdir')\" ]]"

huella="$(sha256sum "$PRIV")"
correr llave-video
comprobar "sin --rotar, si ya existe, termina con 0" test $? -eq 0
comprobar "sin --rotar no regenera la llave" test "$(sha256sum "$PRIV")" == "$huella"
comprobar "sin --rotar no llama a put-parameter" bash -c "! grep -q 'put-parameter' '$TMP/llamadas'"

correr llave-video --rotar --aprobado
comprobar "--rotar --aprobado termina con 0" test $? -eq 0
comprobar "--rotar genera una llave nueva" test "$(sha256sum "$PRIV")" != "$huella"

huella="$(sha256sum "$PRIV")"
correr llave-video --rotar
comprobar "--rotar sin --aprobado ni terminal se cancela con código 2" test $? -eq 2
comprobar "--rotar cancelado no cambia la llave" test "$(sha256sum "$PRIV")" == "$huella"

if ((fallos > 0)); then
  echo "llave-video: $fallos prueba(s) fallaron"
  exit 1
fi
echo "llave-video: todas las pruebas pasaron"

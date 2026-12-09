#!/usr/bin/env bash
# Pruebas de la guardia de identidad de elearning.sh (tasks.md T007) con un `aws` simulado: no toca la nube.
set -uo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="$AQUI/../elearning.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fallos=0

# `aws` simulado: registra el perfil y las credenciales que recibe y responde con el ARN de $ARN_SIMULADO.
mkdir -p "$TMP/bin"
cat >"$TMP/bin/aws" <<'EOF'
#!/usr/bin/env bash
echo "perfil=${AWS_PROFILE:-} key=${AWS_ACCESS_KEY_ID:-}" >>"$REGISTRO_AWS"
case "$*" in
  *"sts get-caller-identity"*"Account"*) echo "123456789012" ;;
  *"sts get-caller-identity"*) echo "$ARN_SIMULADO" ;;
  *"ssm get-parameter"*) exit 254 ;;
  *) echo "{}" ;;
esac
EOF
chmod +x "$TMP/bin/aws"

correr() { # correr <arn> [variables extra...] -- <args>
  local arn="$1"; shift
  env -i HOME="$TMP" PATH="$TMP/bin:/usr/bin:/bin" REGISTRO_AWS="$TMP/registro" ARN_SIMULADO="$arn" \
    ELEARNING_SIN_EVIDENCIAS=1 "$@"
}

esperar() { # esperar <descripción> <código esperado> <código obtenido>
  if [[ "$2" == "$3" ]]; then echo "ok   - $1"; else echo "FALLA - $1 (esperado $2, obtenido $3)"; fallos=$((fallos + 1)); fi
}

: >"$TMP/registro"
correr "arn:aws:iam::123456789012:user/kawsay-deploy" bash "$CLI" estado >/dev/null 2>&1
esperar "rechaza la identidad de otro proyecto" 3 $?

correr "arn:aws:iam::123456789012:user/elearning-deployer" bash "$CLI" costo normal >/dev/null 2>&1
esperar "costo no necesita identidad y funciona" 0 $?

: >"$TMP/registro"
correr "arn:aws:iam::123456789012:user/elearning-deployer" AWS_PROFILE=default AWS_ACCESS_KEY_ID=AKIAOTRO \
  bash "$CLI" estado >/dev/null 2>&1
if grep -q "perfil=default" "$TMP/registro" || grep -q "key=AKIAOTRO" "$TMP/registro"; then
  echo "FALLA - usó el perfil default o credenciales del entorno"; fallos=$((fallos + 1))
else
  echo "ok   - fuerza el perfil elearning y descarta credenciales del entorno"
fi

correr "arn:aws:sts::123456789012:assumed-role/elearning-github-operar/gh-1" GITHUB_ACTIONS=true \
  bash "$CLI" estado >/dev/null 2>&1
esperar "en GitHub acepta el rol elearning-github-operar" 0 $?

correr "arn:aws:sts::123456789012:assumed-role/otro-rol/gh-1" GITHUB_ACTIONS=true bash "$CLI" estado >/dev/null 2>&1
esperar "en GitHub rechaza otros roles" 3 $?

correr "arn:aws:iam::123456789012:user/elearning-deployer" bash "$CLI" orden-inexistente >/dev/null 2>&1
esperar "orden desconocida" 1 $?

if ((fallos > 0)); then echo "$fallos prueba(s) fallaron"; exit 1; fi
echo "guardia: todas las pruebas pasaron"

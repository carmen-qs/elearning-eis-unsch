#!/usr/bin/env bash
# Pruebas de apagar/encender/nivel/capacidad/destruir (tasks.md T061; contracts/ops-cli.md) con `aws`, `terraform` y
# `curl` simulados: no toca la nube ni lee el .env real.
set -uo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="$AQUI/../elearning.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fallos=0
mkdir -p "$TMP/bin" "$TMP/tf"
: >"$TMP/tf/demo.auto.tfvars"
printf 'CLOUDFLARE_DNS_API_TOKEN=token-falso-de-prueba-123456\n' >"$TMP/env"

# `aws` simulado con estado en archivos: configuración en SSM y estado de RDS.
cat >"$TMP/bin/aws" <<'EOS'
#!/usr/bin/env bash
echo "aws $*" >>"$ESTADO/llamadas"
case "$*" in
  *"sts get-caller-identity"*"Account"*) echo "123456789012" ;;
  *"sts get-caller-identity"*) echo "${ARN_SIMULADO:-arn:aws:iam::123456789012:user/elearning-deployer}" ;;
  *"ssm get-parameter"*"/elearning/demo/config"*) [[ -s "$ESTADO/config" ]] && cat "$ESTADO/config" || exit 254 ;;
  *"ssm put-parameter"*"/elearning/demo/config"*)
    while (($#)); do [[ "$1" == "--value" ]] && printf '%s' "$2" >"$ESTADO/config"; shift; done ;;
  *"ssm get-parameter"*"image_tag"*) echo "abc1234def56" ;;
  *"rds describe-db-instances"*) cat "$ESTADO/rds" ;;
  *"rds stop-db-instance"*) echo stopped >"$ESTADO/rds" ;;
  *"rds start-db-instance"*) echo available >"$ESTADO/rds" ;;
  *"ecs list-services"*) echo "None" ;;
  *"ecs describe-services"*) echo "1" ;;
  *) echo "{}" ;;
esac
EOS
cat >"$TMP/bin/terraform" <<'EOS'
#!/usr/bin/env bash
echo "terraform $*" >>"$ESTADO/llamadas"
[[ "$*" == *"output -raw url_publica"* ]] && echo "https://elearning.kawsayyuyay.site"
exit 0
EOS
cat >"$TMP/bin/curl" <<'EOS'
#!/usr/bin/env bash
salida=""
for a in "$@"; do [[ "$prev" == "-o" ]] && salida="$a"; prev="$a"; done
if [[ "$*" == *"tokens/verify"* ]]; then echo '{"success":true,"result":{"status":"active"}}'; exit 0; fi
[[ -n "$salida" ]] && printf '{"accessToken":"x","items":[]}' >"$salida"
printf '200 0.050'
EOS
chmod +x "$TMP/bin/"*

reiniciar() { # reiniciar <config JSON o vacío> <estado RDS>
  printf '%s' "$1" >"$TMP/config"
  echo "$2" >"$TMP/rds"
  : >"$TMP/llamadas"
}

correr() { # correr [VAR=valor...] -- args del CLI
  local vars=()
  while [[ "$1" != "--" ]]; do vars+=("$1"); shift; done
  shift
  env -i HOME="$TMP" PATH="$TMP/bin:/usr/bin:/bin" ESTADO="$TMP" ELEARNING_DIR_TF="$TMP/tf" ELEARNING_ENV="$TMP/env" \
    ELEARNING_SIN_EVIDENCIAS=1 HUMO_SIN_LOGIN=1 HUMO_SALIDA="$TMP/humo.json" "${vars[@]}" bash "$CLI" "$@" </dev/null >"$TMP/salida" 2>&1
}

comprobar() { # comprobar <descripción> <orden...>
  local d="$1"
  shift
  if "$@"; then echo "ok   - $d"; else echo "FALLA - $d"; sed "s/^/        /" "$TMP/salida" | tail -n 12; fallos=$((fallos + 1)); fi
}
aplico() { grep -q -- "terraform .*apply.*$1" "$TMP/llamadas"; }
no_aplico() { ! grep -q "terraform .*apply" "$TMP/llamadas"; }

ENCENDIDO='{"apagado_borra_redis": false, "capacidad": "spot", "encendido": true, "nivel": "normal"}'
CARGA='{"apagado_borra_redis": false, "capacidad": "spot", "encendido": true, "nivel": "carga"}'
APAGADO='{"apagado_borra_redis": false, "capacidad": "spot", "encendido": false, "nivel": "normal"}'

reiniciar "$ENCENDIDO" available
correr -- apagar --aprobado
comprobar "apagar con --aprobado termina con 0" test $? -eq 0
comprobar "apagar aplica encendido=false" aplico "encendido=false"
comprobar "apagar detiene RDS" grep -q "rds stop-db-instance" "$TMP/llamadas"
comprobar "apagar guarda la configuración" grep -q '"encendido": false' "$TMP/config"

: >"$TMP/llamadas"
correr -- apagar --aprobado
comprobar "apagar dos veces no falla" test $? -eq 0
comprobar "la segunda vez no intenta detener RDS otra vez" bash -c "! grep -q 'rds stop-db-instance' '$TMP/llamadas'"

reiniciar "$ENCENDIDO" available
correr -- apagar
comprobar "sin --aprobado ni terminal se cancela con código 2" test $? -eq 2
comprobar "cancelado no aplica nada" no_aplico

reiniciar "$CARGA" available
correr -- apagar --aprobado
comprobar "apagar desde carga pasa a nivel normal en el mismo paso" aplico "nivel=normal"

reiniciar "" stopped
correr -- encender --aprobado
comprobar "encender exige que el entorno exista (código 4)" test $? -eq 4

reiniciar "$APAGADO" stopped
correr -- encender --aprobado
comprobar "encender arranca RDS, aplica y pasa el humo" test $? -eq 0
comprobar "encender aplica encendido=true" aplico "encendido=true"
comprobar "encender arranca RDS" grep -q "rds start-db-instance" "$TMP/llamadas"

reiniciar "$APAGADO" stopped
correr -- nivel carga --aprobado
comprobar "nivel carga exige encendido (código 4)" test $? -eq 4

reiniciar "$ENCENDIDO" available
correr -- nivel turbo --aprobado
comprobar "nivel inválido (código 1)" test $? -eq 1

reiniciar "$ENCENDIDO" available
correr -- capacidad on-demand --aprobado
comprobar "capacidad on-demand aplica" aplico "capacidad=on-demand"

reiniciar "$ENCENDIDO" available
correr GITHUB_ACTIONS=true ARN_SIMULADO=arn:aws:sts::123456789012:assumed-role/elearning-github-operar/gh -- destruir --aprobado
comprobar "destruir se rechaza en GitHub (código 4)" test $? -eq 4
comprobar "destruir en GitHub no llama a terraform" bash -c "! grep -q terraform '$TMP/llamadas'"

reiniciar "$ENCENDIDO" available
correr GITHUB_ACTIONS=true CLOUDFLARE_DNS_API_TOKEN=token-falso-de-prueba-123456 \
  ARN_SIMULADO=arn:aws:sts::123456789012:assumed-role/elearning-github-operar/gh -- apagar --aprobado
comprobar "en GitHub el rol operar puede apagar" test $? -eq 0

reiniciar "$ENCENDIDO" available
correr GITHUB_ACTIONS=true ARN_SIMULADO=arn:aws:sts::123456789012:assumed-role/kawsay-deploy/gh -- apagar --aprobado
comprobar "en GitHub un rol ajeno se rechaza (código 3)" test $? -eq 3

if grep -q "token-falso-de-prueba-123456" "$TMP/salida" "$TMP/llamadas"; then
  echo "FALLA - el token de Cloudflare apareció en la salida o en las llamadas"; fallos=$((fallos + 1))
else
  echo "ok   - el token de Cloudflare nunca se imprime"
fi

if ((fallos == 0)); then echo "apagar_encender: todas las pruebas pasaron"; else echo "apagar_encender: $fallos pruebas fallaron"; exit 1; fi

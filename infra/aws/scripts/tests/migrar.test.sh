#!/usr/bin/env bash
# Prueba de `migrar` (primer despliegue): la definición del migrador creada por Terraform tiene la etiqueta
# «pendiente»; `migrar` debe registrar una revisión con la etiqueta publicada antes de lanzar la tarea.
set -uo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="$AQUI/../elearning.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fallos=0
mkdir -p "$TMP/bin"

cat >"$TMP/bin/aws" <<'EOS2'
#!/usr/bin/env bash
echo "aws $*" >>"$ESTADO/llamadas"
case "$*" in
  *"sts get-caller-identity"*"Account"*) echo "123456789012" ;;
  *"sts get-caller-identity"*) echo "arn:aws:iam::123456789012:user/elearning-deployer" ;;
  *"ssm get-parameter"*"image_tag"*) echo "abc1234def56" ;;
  *"rds describe-db-instances"*) echo available ;;
  *"ec2 describe-subnets"*) echo "subnet-1	subnet-2" ;;
  *"ec2 describe-security-groups"*) echo "sg-1" ;;
  *"ecs describe-task-definition"*)
    echo '{"family":"elearning-demo-migrator","containerDefinitions":[{"name":"migrator","image":"123456789012.dkr.ecr.us-east-1.amazonaws.com/elearning/migrator:pendiente"}],"cpu":"512","memory":"1024"}' ;;
  *"ecs register-task-definition"*)
    for a in "$@"; do [[ "$a" == *containerDefinitions* ]] && printf '%s' "$a" >"$ESTADO/registrada"; done
    echo "arn:aws:ecs:us-east-1:123456789012:task-definition/elearning-demo-migrator:2" ;;
  *"ecs run-task"*) echo "arn:aws:ecs:us-east-1:123456789012:task/elearning-demo/t1" ;;
  *"ecs describe-tasks"*) echo "0" ;;
  *) echo "" ;;
esac
EOS2
chmod +x "$TMP/bin/aws"

: >"$TMP/llamadas"
env -i HOME="$TMP" PATH="$TMP/bin:/usr/bin:/bin" ESTADO="$TMP" ELEARNING_SIN_EVIDENCIAS=1 \
  bash "$CLI" migrar </dev/null >"$TMP/salida" 2>&1
codigo=$?

comprobar() { # comprobar <descripción> <orden...>
  local d="$1"
  shift
  if "$@"; then echo "ok   - $d"; else echo "FALLA - $d"; sed "s/^/        /" "$TMP/salida" | tail -n 12; fallos=$((fallos + 1)); fi
}

comprobar "migrar termina con 0" test "$codigo" -eq 0
comprobar "registra una revisión con la etiqueta publicada" grep -q "migrator:abc1234def56" "$TMP/registrada"
comprobar "lanza la revisión nueva, no la de «pendiente»" \
  grep -q "run-task.*--task-definition arn:aws:ecs:us-east-1:123456789012:task-definition/elearning-demo-migrator:2" "$TMP/llamadas"

if ((fallos > 0)); then
  echo "migrar: $fallos prueba(s) fallaron"
  exit 1
fi
echo "migrar: todas las pruebas pasaron"

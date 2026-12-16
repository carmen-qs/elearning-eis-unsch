#!/usr/bin/env bash
# CLI de operación del entorno demo en AWS (spec 013; contrato: specs/013-despliegue-aws-cloudflare/contracts/ops-cli.md).
# Uso: infra/aws/scripts/elearning.sh <orden> [argumentos] [--aprobado]
set -euo pipefail
# shellcheck disable=SC2034  # APROBADO lo leen las funciones de lib/

DIR_SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/comun.sh
source "$DIR_SCRIPTS/lib/comun.sh"
# shellcheck source=lib/guardia.sh
source "$DIR_SCRIPTS/lib/guardia.sh"
# shellcheck source=lib/terraform.sh
source "$DIR_SCRIPTS/lib/terraform.sh"
for extra in "$DIR_SCRIPTS"/lib/ordenes-*.sh; do
  # shellcheck source=/dev/null
  [[ -f "$extra" ]] && source "$extra"
done

ayuda() {
  cat <<'EOF'
Uso: infra/aws/scripts/elearning.sh <orden> [argumentos] [--aprobado]

Sin costo:
  validar                    fmt, validate, tflint, terraform test (simulado) y shellcheck
  costo [normal|carga]       estimación por día (Spot y on-demand), apagado y ejemplo de 8 días
  plan                       terraform plan con la configuración vigente (no cambia nada)
  estado                     encendido/apagado, nivel, capacidad, tareas, RDS y costo diario actual
  llave-video [--rotar]      llave de firma de video en SSM (privada SecureString; solo prefijo y longitud)

Con costo (piden confirmación, o --aprobado):
  bootstrap                  bucket S3 del estado (una vez; céntimos al mes)
  secretos                   carga en SSM los secretos desde .env (muestra solo prefijo y longitud)
  imagenes [nombre…]         construye en secuencia y publica en ECR con la etiqueta del commit
  crear                      crea el entorno (nivel normal, capacidad Spot)
  migrar                     ejecuta las migraciones y semillas en la nube
  ingestar                   re-ingesta las transcripciones de los cursos semilla
  humo                       prueba de humo contra https://elearning.kawsayyuyay.site
  apagar | encender          apaga o enciende conservando los datos
  nivel normal|carga         cambia el nivel (réplicas para k6)
  capacidad spot|on-demand   cambia la capacidad de los contenedores
  destruir                   borra todo (solo desde la terminal)

Usadas por GitHub Actions (deploy.yml):
  comprobar-encendido        falla si el entorno está apagado
  desplegar <sha>            migra y despliega una etiqueta ya publicada (sin Terraform)

Orden de la primera vez: bootstrap → crear → secretos → imagenes → migrar → encender → humo
EOF
}

orden_validar() {
  requiere terraform tflint shellcheck
  local fallos=0
  info "→ terraform fmt"; terraform -chdir="$DIR_AWS" fmt -check -recursive || fallos=1
  info "→ terraform validate (sin backend)"
  terraform -chdir="$DIR_TF" init -backend=false -input=false >/dev/null && terraform -chdir="$DIR_TF" validate || fallos=1
  info "→ terraform test (proveedores simulados)"; terraform -chdir="$DIR_TF" test || fallos=1
  info "→ tflint"; (cd "$DIR_TF" && tflint --init >/dev/null && tflint) || fallos=1
  info "→ shellcheck"; shellcheck -x "$DIR_AWS"/scripts/*.sh "$DIR_AWS"/scripts/lib/*.sh "$DIR_AWS"/scripts/tests/*.sh || fallos=1
  info "→ pruebas del CLI"
  local prueba
  for prueba in "$DIR_AWS"/scripts/tests/*.test.sh; do bash "$prueba" || fallos=1; done
  ((fallos == 0)) || morir "$SALIDA_ERROR" "La validación encontró problemas."
  info "✅ Validación completa."
}

orden_costo() {
  python3 -I "$DIR_AWS/scripts/lib/costo.py" "$DIR_AWS/precios-us-east-1.json" "$DIR_AWS/servicios.json" "${1:-todo}"
}

orden_plan() {
  verificar_identidad
  preparar_cloudflare
  local config
  config="$(leer_config)"
  [[ -n "$config" ]] || config="$CONFIG_POR_DEFECTO"
  orden_costo
  info ""
  tf_init
  tf_plan "$config"
}

orden_estado() {
  verificar_identidad
  local config
  config="$(leer_config)"
  if [[ -z "$config" ]]; then
    info "El entorno no existe todavía (o fue destruido). Costo diario actual: ≈ US$ 0."
    return 0
  fi
  local encendido nivel capacidad
  encendido="$(campo_config "$config" encendido)"
  nivel="$(campo_config "$config" nivel)"
  capacidad="$(campo_config "$config" capacidad)"
  info "Entorno demo: $([[ "$encendido" == "true" ]] && echo ENCENDIDO || echo APAGADO) · nivel $nivel · capacidad $capacidad"
  info "Etiqueta de imágenes: $(aws ssm get-parameter --name "$SSM_RAIZ/image_tag" --query Parameter.Value --output text 2>/dev/null || echo '—')"

  local rds
  rds="$(aws rds describe-db-instances --db-instance-identifier elearning-demo-pg \
    --query 'DBInstances[0].DBInstanceStatus' --output text 2>/dev/null || echo 'no existe')"
  info "Base de datos (RDS): $rds"
  if [[ "$encendido" == "false" && "$rds" == "available" ]]; then
    aviso "La base está encendida con el entorno apagado: AWS la reenciende sola a los 7 días. Ejecuta «apagar» de nuevo."
  fi

  local servicios
  servicios="$(aws ecs list-services --cluster elearning-demo --query 'serviceArns' --output text 2>/dev/null || true)"
  if [[ -n "$servicios" && "$servicios" != "None" ]]; then
    # shellcheck disable=SC2086
    aws ecs describe-services --cluster elearning-demo --services $servicios \
      --query 'services[].[serviceName, desiredCount, runningCount]' --output text |
      awk '{printf "  %-22s deseadas=%s en marcha=%s\n", $1, $2, $3}'
  fi
  local gb
  gb="$(gb_videos)"
  info "Videos en S3: ${gb:-0} GB (≈ US\$ 0,023 por GB al mes, también apagado)"
  info "Costo diario estimado en este estado: ≈ US$ $(costo_dia "$config")"
}

orden_bootstrap() {
  verificar_identidad
  requiere terraform
  confirmar "Se creará el bucket S3 del estado de Terraform (elearning-eis-tfstate-<cuenta>). Costo: céntimos al mes. Se conserva al destruir."
  terraform -chdir="$DIR_AWS/bootstrap" init -input=false >/dev/null
  terraform -chdir="$DIR_AWS/bootstrap" apply -auto-approve -input=false -var "cuenta_aws_permitida=$CUENTA_AWS"
  registrar "bootstrap: bucket del estado listo"
}

main() {
  local args=() a
  for a in "$@"; do
    if [[ "$a" == "--aprobado" ]]; then APROBADO=1; else args+=("$a"); fi
  done
  set -- "${args[@]+"${args[@]}"}"
  local orden="${1:-ayuda}"
  shift || true
  case "$orden" in
    ayuda | -h | --help) ayuda ;;
    validar) orden_validar ;;
    costo) orden_costo "${1:-todo}" ;;
    plan) orden_plan ;;
    estado) orden_estado ;;
    bootstrap) orden_bootstrap ;;
    *)
      local funcion="orden_${orden//-/_}"
      if declare -F "$funcion" >/dev/null; then
        "$funcion" "$@"
      else
        error "Orden desconocida: $orden"
        ayuda >&2
        exit "$SALIDA_ERROR"
      fi
      ;;
  esac
}

main "$@"

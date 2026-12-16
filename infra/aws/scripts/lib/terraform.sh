#!/usr/bin/env bash
# shellcheck disable=SC2034  # variables usadas por los demás archivos del CLI
# Invocación de Terraform y configuración operativa del entorno. Se carga con `source`.

# Configuración operativa vigente (data-model.md «Entorno demo»): la guarda el CLI en SSM para que la terminal y
# GitHub Actions usen siempre los mismos valores de encendido, nivel y capacidad.
CONFIG_POR_DEFECTO='{"encendido": true, "nivel": "normal", "capacidad": "spot", "apagado_borra_redis": false}'

leer_config() { # imprime el JSON de configuración; vacío si el entorno no existe
  aws ssm get-parameter --name "$SSM_CONFIG" --query Parameter.Value --output text 2>/dev/null || true
}

campo_config() { # campo_config <json> <campo>
  python3 -I -c 'import sys,json; v=json.loads(sys.argv[1]).get(sys.argv[2]); print(str(v).lower() if isinstance(v,bool) else v)' "$1" "$2"
}

guardar_config() { # guardar_config <json>
  aws ssm put-parameter --name "$SSM_CONFIG" --type String --overwrite --value "$1" >/dev/null
}

actualizar_config() { # actualizar_config <json> <campo> <valor> → imprime el JSON nuevo
  python3 -I -c '
import sys, json
c = json.loads(sys.argv[1]); v = sys.argv[3]
c[sys.argv[2]] = {"true": True, "false": False}.get(v, v)
print(json.dumps(c, sort_keys=True))' "$1" "$2" "$3"
}

bucket_estado() { printf 'elearning-eis-tfstate-%s' "$CUENTA_AWS"; }

tf_init() {
  requiere terraform
  local args=(-input=false -reconfigure
    "-backend-config=bucket=$(bucket_estado)"
    "-backend-config=key=demo/terraform.tfstate"
    "-backend-config=region=us-east-1")
  en_github || args+=("-backend-config=profile=elearning")
  aws s3api head-bucket --bucket "$(bucket_estado)" >/dev/null 2>&1 ||
    morir "$SALIDA_ESTADO" "No existe el bucket del estado. Ejecuta primero: elearning.sh bootstrap"
  terraform -chdir="$DIR_TF" init "${args[@]}" >/dev/null ||
    morir "$SALIDA_ERROR" "terraform init falló."
}

# Variables de Terraform a partir de la configuración operativa.
etiqueta_imagen() { # etiqueta vigente en SSM; «pendiente» si el entorno aún no tiene imágenes
  local tag
  tag="$(aws ssm get-parameter --name "$SSM_RAIZ/image_tag" --query Parameter.Value --output text 2>/dev/null || true)"
  echo "${tag:-pendiente}"
}

tf_vars() { # tf_vars <json>
  # La llave pública de firma de video (spec 015) la lee Terraform desde SSM: sin ella, plan y apply fallan.
  llave_video_existe ||
    morir "$SALIDA_ESTADO" "Falta la llave de firma de video en SSM. Ejecuta primero: elearning.sh llave-video (sin costo)"
  TF_ARGS=(-input=false
    "-var=cuenta_aws_permitida=$CUENTA_AWS"
    "-var=encendido=$(campo_config "$1" encendido)"
    "-var=nivel=$(campo_config "$1" nivel)"
    "-var=capacidad=$(campo_config "$1" capacidad)"
    "-var=apagado_borra_redis=$(campo_config "$1" apagado_borra_redis)"
    "-var=image_tag=$(etiqueta_imagen)")
  if en_github; then
    TF_ARGS+=("-var=aws_profile=")
    # En GitHub la lista de destinatarios de SES viene de la variable del environment (no hay demo.auto.tfvars).
    if [[ -n "${SES_DESTINATARIOS_DEMO:-}" ]]; then
      TF_ARGS+=("-var=ses_destinatarios_demo=$SES_DESTINATARIOS_DEMO")
    fi
  elif [[ ! -f "$DIR_TF/demo.auto.tfvars" ]]; then
    morir "$SALIDA_ERROR" "Falta infra/aws/terraform/demo.auto.tfvars (copia demo.auto.tfvars.example)."
  fi
}

tf_plan() { # tf_plan <json> → muestra el plan sin aplicar
  tf_vars "$1"
  terraform -chdir="$DIR_TF" plan "${TF_ARGS[@]}"
}

tf_apply() { # tf_apply <json>
  tf_vars "$1"
  terraform -chdir="$DIR_TF" apply -auto-approve "${TF_ARGS[@]}" || morir "$SALIDA_ERROR" "terraform apply falló."
}

costo_dia() { # costo_dia <json> → costo diario estimado con esa configuración
  python3 -I "$DIR_AWS/scripts/lib/costo.py" "$DIR_AWS/precios-us-east-1.json" "$DIR_AWS/servicios.json" actual \
    "$(campo_config "$1" encendido)" "$(campo_config "$1" nivel)" "$(campo_config "$1" capacidad)" \
    "$(campo_config "$1" apagado_borra_redis)"
}

#!/usr/bin/env bash
# shellcheck disable=SC2034
# Órdenes que crean, cambian o borran el entorno (contracts/ops-cli.md). Se carga con `source` desde elearning.sh.
# Toda orden con costo muestra el costo diario resultante y pide «si» (o --aprobado) antes de tocar nada.

CLUSTER="elearning-demo"
RDS_ID="elearning-demo-pg"
IMAGENES_SERVICIOS=(web gateway pgbouncer auth catalog purchase progress certificate ai-assistant notification-worker migrator)

# Dockerfile de cada imagen (contexto: raíz del monorepo).
dockerfile_de() {
  case "$1" in
    web) echo "apps/web/Dockerfile" ;;
    gateway | pgbouncer | migrator) echo "infra/aws/docker/$1.Dockerfile" ;;
    *) echo "services/$1/Dockerfile" ;;
  esac
}

config_vigente() { # imprime la configuración guardada o la de por defecto
  local c
  c="$(leer_config)"
  printf '%s' "${c:-$CONFIG_POR_DEFECTO}"
}

al_mes() { # al_mes <costo diario «4,22»> → «126,60»
  python3 -I -c 'import sys; print(f"{float(sys.argv[1].replace(",", ".")) * 30:.2f}".replace(".", ","))' "$1"
}

# Muestra el costo diario/mensual de una configuración nueva frente a la actual y pide confirmación.
confirmar_cambio() { # confirmar_cambio <json actual> <json nuevo> <descripción>
  local antes despues
  antes="$(costo_dia "$1")"
  despues="$(costo_dia "$2")"
  info "Costo diario estimado: US\$ $antes → US\$ $despues (≈ US\$ $(al_mes "$despues") al mes si quedara así)."
  info "Para borrar todo en cualquier momento: infra/aws/scripts/elearning.sh destruir"
  confirmar "$3"
}

# Aplica una configuración con Terraform y, si todo salió bien, la guarda en SSM.
aplicar() { # aplicar <json nuevo>
  tf_init
  tf_apply "$1"
  guardar_config "$1"
}

esperar_estables() {
  local servicios
  servicios="$(aws ecs list-services --cluster "$CLUSTER" --query 'serviceArns' --output text)"
  [[ -n "$servicios" && "$servicios" != "None" ]] || return 0
  info "Esperando a que los servicios estén estables (puede tardar varios minutos)…"
  # shellcheck disable=SC2086
  aws ecs wait services-stable --cluster "$CLUSTER" --services $servicios ||
    morir "$SALIDA_ERROR" "Los servicios no se estabilizaron; revisa «estado» y los registros en CloudWatch."
}

estado_rds() {
  aws rds describe-db-instances --db-instance-identifier "$RDS_ID" \
    --query 'DBInstances[0].DBInstanceStatus' --output text 2>/dev/null || echo "no-existe"
}

arrancar_rds() {
  local st
  st="$(estado_rds)"
  case "$st" in
    available) return 0 ;;
    stopped)
      info "Arrancando la base de datos (RDS)…"
      aws rds start-db-instance --db-instance-identifier "$RDS_ID" >/dev/null
      ;;
    starting) ;;
    *) morir "$SALIDA_ESTADO" "La base de datos está en estado «$st»; espera unos minutos y vuelve a intentar." ;;
  esac
  aws rds wait db-instance-available --db-instance-identifier "$RDS_ID"
}

# ---------------------------------------------------------------------------------------------------------------

orden_secretos() {
  verificar_identidad
  local nombres=() n faltan=0
  # shellcheck disable=SC2016  # las comillas invertidas son de JMESPath, no de bash
  mapfile -t nombres < <(aws ssm describe-parameters \
    --parameter-filters "Key=Name,Option=BeginsWith,Values=$SSM_RAIZ/secretos/" \
    --query 'Parameters[?Description!=null && starts_with(Description, `Origen .env`)].Name' --output text | tr '\t' '\n' | sed '/^$/d')
  ((${#nombres[@]} > 0)) || morir "$SALIDA_ESTADO" "No hay parámetros de origen .env: ejecuta primero «crear»."
  for n in "${nombres[@]}"; do
    [[ -n "$(leer_env "${n##*/}" || true)" ]] || {
      error "Falta ${n##*/} en .env"
      faltan=1
    }
  done
  ((faltan == 0)) || morir "$SALIDA_ERROR" "Completa .env antes de cargar los secretos (no se cambió nada)."

  local tmp valor
  tmp="$(umask 077 && mktemp)"
  trap 'rm -f "$tmp"; trap - RETURN' RETURN
  for n in "${nombres[@]}"; do
    valor="$(leer_env "${n##*/}")"
    printf '%s' "$valor" >"$tmp"
    # El valor viaja en un archivo temporal privado: nunca en la línea de órdenes ni en pantalla.
    aws ssm put-parameter --name "$n" --type SecureString --overwrite --value "file://$tmp" >/dev/null
    info "  ${n##*/} · $(describir_secreto "$valor")"
  done
  : >"$tmp"
  registrar "secretos: ${#nombres[@]} parámetros cargados desde .env"
  info "✅ Secretos cargados. Los servicios los toman al (re)desplegarse."
}

orden_imagenes() {
  verificar_identidad
  requiere docker git
  local tag registro nombres=("$@") n
  ((${#nombres[@]} > 0)) || nombres=("${IMAGENES_SERVICIOS[@]}")
  tag="$(git -C "$RAIZ_REPO" rev-parse --short=12 HEAD)"
  if [[ -n "$(git -C "$RAIZ_REPO" status --porcelain --untracked-files=no)" ]]; then
    morir "$SALIDA_ESTADO" "Hay cambios sin commit: las imágenes deben corresponder a un commit (etiqueta inmutable)."
  fi
  registro="$CUENTA_AWS.dkr.ecr.us-east-1.amazonaws.com"
  aws ecr get-login-password | docker login --username AWS --password-stdin "$registro" >/dev/null
  for n in "${nombres[@]}"; do
    if aws ecr describe-images --repository-name "elearning/$n" --image-ids "imageTag=$tag" >/dev/null 2>&1; then
      info "[$n] $tag ya está en ECR"
      continue
    fi
    info "[$n] construyendo $tag (una imagen a la vez)…"
    docker build --platform linux/amd64 -f "$RAIZ_REPO/$(dockerfile_de "$n")" -t "$registro/elearning/$n:$tag" "$RAIZ_REPO"
    docker push "$registro/elearning/$n:$tag"
  done
  aws ssm put-parameter --name "$SSM_RAIZ/image_tag" --type String --overwrite --value "$tag" >/dev/null
  registrar "imagenes: ${nombres[*]} → $tag"
  info "✅ Imágenes publicadas con la etiqueta $tag."
}

orden_crear() {
  verificar_identidad
  preparar_cloudflare
  local nuevo
  nuevo="$(actualizar_config "$(config_vigente)" encendido true)"
  orden_costo normal
  info ""
  info "Antes de crear: la Configuration Rule de SSL Full (strict) para elearning.kawsayyuyay.site debe existir"
  info "(quickstart.md §3.1). Sin ella, Cloudflare puede quedar en un bucle de redirecciones."
  info "Costo diario estimado una vez encendido: US\$ $(costo_dia "$nuevo") (≈ US\$ $(al_mes "$(costo_dia "$nuevo")") al mes si quedara así)."
  info "Mientras no haya imágenes, solo cuestan ALB, RDS y Redis (≈ US\$ 1,9 por día)."
  info "Para borrar todo en cualquier momento: infra/aws/scripts/elearning.sh destruir"
  confirmar "Se creará el entorno demo en AWS (servicios en 0 hasta publicar imágenes y migrar)."
  llave_video_existe || orden_llave_video
  aplicar "$nuevo"
  registrar "crear: entorno creado ($(etiqueta_imagen))"
  info "✅ Entorno creado. Siguientes pasos: secretos → imagenes → migrar → encender."
}

orden_migrar() {
  verificar_identidad
  [[ "$(etiqueta_imagen)" != "pendiente" ]] || morir "$SALIDA_ESTADO" "Primero publica las imágenes: elearning.sh imagenes"
  arrancar_rds
  local subredes sg red tarea estado codigo tag definicion migrador="elearning-demo-migrator"
  # Terraform crea el migrador con la etiqueta vigente al aplicar («pendiente» en el primer despliegue): si no es
  # la publicada, se registra una revisión con ella antes de lanzar la tarea.
  tag="$(etiqueta_imagen)"
  definicion="$(aws ecs describe-task-definition --task-definition "$migrador" --query taskDefinition --output json)"
  if [[ "$definicion" != *"/elearning/migrator:$tag\""* ]]; then
    migrador="$(registrar_revision "$definicion" "$tag")"
    info "[migrator] revisión con la etiqueta $tag"
  fi
  subredes="$(aws ec2 describe-subnets --filters Name=tag:Name,Values=elearning-demo-publica-* \
    --query 'Subnets[].SubnetId' --output text | tr '\t' ',')"
  sg="$(aws ec2 describe-security-groups --filters Name=group-name,Values=elearning-demo-tareas \
    --query 'SecurityGroups[0].GroupId' --output text)"
  red="awsvpcConfiguration={subnets=[$subredes],securityGroups=[$sg],assignPublicIp=ENABLED}"
  info "Lanzando la tarea de migraciones (on-demand)…"
  tarea="$(aws ecs run-task --cluster "$CLUSTER" --task-definition "$migrador" \
    --launch-type FARGATE --network-configuration "$red" --query 'tasks[0].taskArn' --output text)"
  aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$tarea"
  codigo="$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$tarea" \
    --query 'tasks[0].containers[0].exitCode' --output text)"
  estado="ok"
  [[ "$codigo" == "0" ]] || estado="falló (código $codigo)"
  info "Final del registro:"
  aws logs tail "/ecs/elearning-demo/migrator" --since 15m 2>/dev/null | tail -n 15 || true
  registrar "migrar: $estado"
  [[ "$codigo" == "0" ]] || morir "$SALIDA_ERROR" "Las migraciones fallaron (código $codigo)."
  info "✅ Migraciones y semillas aplicadas."
}

orden_ingestar() {
  verificar_identidad
  local subredes sg red tarea codigo override
  subredes="$(aws ec2 describe-subnets --filters Name=tag:Name,Values=elearning-demo-publica-* \
    --query 'Subnets[].SubnetId' --output text | tr '\t' ',')"
  sg="$(aws ec2 describe-security-groups --filters Name=group-name,Values=elearning-demo-tareas \
    --query 'SecurityGroups[0].GroupId' --output text)"
  red="awsvpcConfiguration={subnets=[$subredes],securityGroups=[$sg],assignPublicIp=ENABLED}"
  override='{"containerOverrides":[{"name":"ai-assistant","command":["node","scripts/reingestar.mjs"],"environment":[{"name":"AI_ASSISTANT_URL","value":"http://ai-assistant.elearning.internal:3006"}]}]}'
  info "Re-ingestando las transcripciones de las clases con video…"
  tarea="$(aws ecs run-task --cluster "$CLUSTER" --task-definition elearning-demo-ai-assistant \
    --launch-type FARGATE --network-configuration "$red" --overrides "$override" \
    --query 'tasks[0].taskArn' --output text)"
  aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$tarea"
  codigo="$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$tarea" \
    --query 'tasks[0].containers[0].exitCode' --output text)"
  registrar "ingestar: código $codigo"
  [[ "$codigo" == "0" ]] || morir "$SALIDA_ERROR" "La re-ingesta terminó con errores (código $codigo); revisa los registros de ai-assistant."
  info "✅ Re-ingesta completa."
}

orden_apagar() {
  verificar_identidad
  preparar_cloudflare
  local actual nuevo
  actual="$(leer_config)"
  [[ -n "$actual" ]] || morir "$SALIDA_ESTADO" "El entorno no existe: no hay nada que apagar."
  # RDS no se puede detener con réplica: apagar vuelve siempre al nivel normal en el mismo paso.
  nuevo="$(actualizar_config "$(actualizar_config "$actual" encendido false)" nivel normal)"
  confirmar_cambio "$actual" "$nuevo" "Se apagará el entorno (0 tareas, sin ALB ni DNS, RDS detenida, nivel normal). Los datos se conservan."
  aplicar "$nuevo"
  if [[ "$(estado_rds)" == "available" ]]; then
    info "Deteniendo la base de datos (AWS la reencenderá sola a los 7 días; «estado» lo avisa)…"
    aws rds stop-db-instance --db-instance-identifier "$RDS_ID" >/dev/null
  fi
  registrar "apagar: costo ≈ US\$ $(costo_dia "$nuevo")/día"
  info "✅ Entorno apagado."
}

orden_encender() {
  verificar_identidad
  preparar_cloudflare
  local actual nuevo
  actual="$(leer_config)"
  [[ -n "$actual" ]] || morir "$SALIDA_ESTADO" "El entorno no existe: créalo primero con «elearning.sh crear»."
  nuevo="$(actualizar_config "$actual" encendido true)"
  confirmar_cambio "$actual" "$nuevo" "Se encenderá el entorno (10–15 minutos)."
  arrancar_rds
  aplicar "$nuevo"
  esperar_estables
  registrar "encender: costo ≈ US\$ $(costo_dia "$nuevo")/día"
  info "✅ Entorno encendido: $(terraform -chdir="$DIR_TF" output -raw url_publica 2>/dev/null || echo 'https://elearning.kawsayyuyay.site')"
  orden_humo
}

orden_nivel() {
  local valor="${1:-}"
  [[ "$valor" == "normal" || "$valor" == "carga" ]] || morir "$SALIDA_ERROR" "Uso: elearning.sh nivel normal|carga"
  verificar_identidad
  preparar_cloudflare
  local actual nuevo
  actual="$(config_vigente)"
  [[ "$(campo_config "$actual" encendido)" == "true" ]] || morir "$SALIDA_ESTADO" "El entorno está apagado: ejecuta «encender» primero."
  nuevo="$(actualizar_config "$actual" nivel "$valor")"
  confirmar_cambio "$actual" "$nuevo" "Se cambiará el nivel a «$valor»."
  aplicar "$nuevo"
  esperar_estables
  registrar "nivel: $valor (≈ US\$ $(costo_dia "$nuevo")/día)"
  info "✅ Nivel $valor."
}

orden_capacidad() {
  local valor="${1:-}"
  [[ "$valor" == "spot" || "$valor" == "on-demand" ]] || morir "$SALIDA_ERROR" "Uso: elearning.sh capacidad spot|on-demand"
  verificar_identidad
  preparar_cloudflare
  local actual nuevo
  actual="$(config_vigente)"
  nuevo="$(actualizar_config "$actual" capacidad "$valor")"
  confirmar_cambio "$actual" "$nuevo" "Se cambiará la capacidad de los contenedores a «$valor» (redespliegue de 3–5 minutos)."
  aplicar "$nuevo"
  [[ "$(campo_config "$nuevo" encendido)" == "true" ]] && esperar_estables
  registrar "capacidad: $valor (≈ US\$ $(costo_dia "$nuevo")/día)"
  info "✅ Capacidad $valor."
}

orden_destruir() {
  en_github && morir "$SALIDA_ESTADO" "«destruir» solo se ejecuta desde la terminal de la estudiante, nunca desde GitHub."
  verificar_identidad
  preparar_cloudflare
  local actual
  actual="$(config_vigente)"
  info "Se BORRARÁ todo el entorno demo: base de datos (sin copia final), Redis, imágenes, registros DNS y secretos."
  info "Se conserva solo el bucket del estado de Terraform (céntimos al mes)."
  confirmar "Esta acción no se puede deshacer."
  tf_init
  tf_vars "$actual"
  terraform -chdir="$DIR_TF" destroy -auto-approve "${TF_ARGS[@]}" || morir "$SALIDA_ERROR" "terraform destroy falló."
  aws ssm delete-parameter --name "$SSM_CONFIG" >/dev/null 2>&1 || true
  local restos archivo
  restos="$(aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=elearning-eis \
    --query 'ResourceTagMappingList[].ResourceARN' --output text | tr '\t' '\n' | grep -v ':s3:::elearning-eis-tfstate-' || true)"
  if ! en_github && [[ "${ELEARNING_SIN_EVIDENCIAS:-0}" != "1" ]]; then
    mkdir -p "$DIR_EVIDENCIAS"
    archivo="$DIR_EVIDENCIAS/$(date +%Y-%m-%d)-destruir.txt"
    printf 'Recursos con Project=elearning-eis tras destruir (sin el bucket del estado):\n%s\n' "${restos:-(ninguno)}" >"$archivo"
  fi
  registrar "destruir: completado"
  if [[ -n "$restos" ]]; then
    aviso "Aún aparecen recursos con el tag (pueden tardar en desaparecer del índice):"
    info "$restos"
  else
    info "✅ Todo borrado. Costo diario: ≈ US\$ 0."
  fi
}

# Falla (código 4) si el entorno no está encendido con la base disponible. La usa deploy.yml antes de construir.
orden_comprobar_encendido() {
  verificar_identidad
  [[ "$(campo_config "$(config_vigente)" encendido)" == "true" && "$(estado_rds)" == "available" ]] ||
    morir "$SALIDA_ESTADO" "El entorno está apagado: ejecuta «elearning.sh encender» antes de desplegar."
  info "Entorno encendido y base disponible."
}

# Despliegue de una etiqueta ya publicada (lo usa deploy.yml; nunca ejecuta Terraform): migra y crea revisiones
# nuevas de las definiciones de tarea con esa imagen; el circuit breaker vuelve atrás si algo falla.
orden_desplegar() {
  local tag="${1:-}"
  [[ "$tag" =~ ^[0-9a-f]{7,40}$ ]] || morir "$SALIDA_ERROR" "Uso: elearning.sh desplegar <sha>"
  orden_comprobar_encendido
  aws ssm put-parameter --name "$SSM_RAIZ/image_tag" --type String --overwrite --value "$tag" >/dev/null
  local definicion nueva servicio
  definicion="$(aws ecs describe-task-definition --task-definition elearning-demo-migrator --query taskDefinition --output json)"
  nueva="$(registrar_revision "$definicion" "$tag")"
  info "[migrator] revisión $nueva"
  orden_migrar
  for servicio in $(aws ecs list-services --cluster "$CLUSTER" --query 'serviceArns[]' --output text | tr '\t' '\n' | sed 's#.*/##'); do
    definicion="$(aws ecs describe-task-definition --task-definition "elearning-demo-$servicio" --query taskDefinition --output json)"
    nueva="$(registrar_revision "$definicion" "$tag")"
    aws ecs update-service --cluster "$CLUSTER" --service "$servicio" --task-definition "$nueva" >/dev/null
    info "[$servicio] → $nueva"
  done
  esperar_estables
  registrar "desplegar: $tag"
  info "✅ Desplegado $tag."
}

registrar_revision() { # registrar_revision <json de la definición> <tag> → imprime el ARN de la revisión nueva
  local entrada
  entrada="$(python3 -I -c '
import json, re, sys
d = json.loads(sys.argv[1]); tag = sys.argv[2]
for c in d["containerDefinitions"]:
    c["image"] = re.sub(r":[^:/]+$", ":" + tag, c["image"])
keep = ["family", "taskRoleArn", "executionRoleArn", "networkMode", "containerDefinitions", "volumes",
        "requiresCompatibilities", "cpu", "memory", "runtimePlatform"]
print(json.dumps({k: d[k] for k in keep if k in d}))' "$1" "$2")"
  aws ecs register-task-definition --cli-input-json "$entrada" \
    --tags key=Project,value=elearning-eis key=Environment,value=demo \
    --query 'taskDefinition.taskDefinitionArn' --output text
}

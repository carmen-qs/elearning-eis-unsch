locals {
  # Tags obligatorios (FR-003) que el proveedor aplica a todo recurso de AWS.
  tags = {
    Project     = "elearning-eis"
    Environment = "demo"
    ManagedBy   = "terraform"
  }

  prefijo         = "elearning-demo"
  hostname        = "${var.subdominio}.${var.dominio}"
  url_publica     = "https://${local.hostname}"
  dominio_interno = "elearning.internal"
  ssm_raiz        = "/elearning/demo"
  carga           = var.nivel == "carga"

  # Contenedores (data-model.md §3): un solo origen compartido con `elearning.sh costo`.
  servicios = { for k, v in jsondecode(file("${path.module}/../servicios.json")) : k => v if k != "_comentario" }

  # Imágenes en ECR: una por servicio más la tarea de migraciones.
  imagenes = toset(concat(keys(local.servicios), ["migrator"]))

  servicios_con_datos = ["auth", "catalog", "purchase", "progress", "certificate", "ai-assistant", "notification-worker"]

  # Secretos que la estudiante carga desde .env con `elearning.sh secretos` (data-model.md §4, origen `env`).
  # Terraform solo crea el nombre con un marcador y nunca ve el valor.
  secretos_env_base = {
    JWT_KEY_ID                      = ["auth"]
    JWT_PRIVATE_KEY                 = ["auth"]
    JWT_PUBLIC_KEY                  = ["auth"]
    SEED_DIRECTOR_NAME              = ["auth"]
    SEED_DIRECTOR_EMAIL             = ["auth"]
    SEED_DIRECTOR_PASSWORD          = ["auth"]
    CULQI_PUBLIC_KEY                = ["purchase"]
    CULQI_SECRET_KEY                = ["purchase"]
    CLOUDFLARE_STREAM_CUSTOMER_CODE = ["progress"]
    CLOUDFLARE_STREAM_KEY_ID        = ["progress"]
    CLOUDFLARE_STREAM_PRIVATE_KEY   = ["progress"]
    CLOUDFLARE_ACCOUNT_ID           = ["ai-assistant"]
    CLOUDFLARE_API_TOKEN            = ["ai-assistant"]
    CLOUDFLARE_WEBHOOK_SECRET       = ["ai-assistant"]
    LLM_API_KEY                     = ["ai-assistant"]
    LLM_BASE_URL                    = ["ai-assistant"]
    LLM_MODEL                       = ["ai-assistant"]
  }
  secretos_env_webhook = var.culqi_webhook_basic ? {
    CULQI_WEBHOOK_USER     = ["purchase"]
    CULQI_WEBHOOK_PASSWORD = ["purchase"]
  } : {}
  secretos_env = merge(local.secretos_env_base, local.secretos_env_webhook)

  # Secretos que genera Terraform (origen `tf`); viven en el estado cifrado del bucket S3 privado.
  secretos_tf = merge(
    {
      DATABASE_URL       = local.servicios_con_datos
      DIRECT_URL         = ["migrator"]
      INTERNAL_API_TOKEN = ["auth", "catalog", "progress", "certificate", "ai-assistant", "notification-worker"]
      DB_PASSWORD        = ["pgbouncer", "pgbouncer-replica"]
    },
    local.carga ? { DATABASE_REPLICA_URL = ["auth", "catalog"] } : {},
  )

  # Servicios ECS: los de servicios.json más, en nivel carga, un PgBouncer hacia la réplica (misma imagen).
  servicios_ecs = merge(local.servicios, local.carga ? { "pgbouncer-replica" = local.servicios.pgbouncer } : {})
  imagen_de     = { for k in keys(local.servicios_ecs) : k => k == "pgbouncer-replica" ? "pgbouncer" : k }

  # Con «pendiente» todavía no hay imágenes publicadas ni migraciones: los servicios quedan en 0.
  servicios_activos = var.encendido && var.image_tag != "pendiente"
  minimo_tareas     = local.servicios_activos ? (local.carga ? 2 : 1) : 0
}

# Secretos en SSM Parameter Store (research.md R6). SecureString estándar con la clave administrada aws/ssm
# (sin costo). Los de origen `env` se crean con un marcador y `elearning.sh secretos` les pone el valor real
# desde .env; Terraform ignora ese valor y nunca lo guarda en el estado.

resource "aws_ssm_parameter" "secreto_env" {
  for_each    = local.secretos_env
  name        = "${local.ssm_raiz}/secretos/${each.key}"
  description = "Origen .env (elearning.sh secretos). Usado por: ${join(", ", each.value)}"
  type        = "SecureString"
  value       = "PENDIENTE"

  lifecycle {
    ignore_changes = [value]
  }
}

resource "random_password" "db" {
  length  = 32
  special = false
}

resource "random_password" "interno" {
  length  = 48
  special = false
}

locals {
  db_usuario = "eis"
  db_nombre  = "eis"
  # Los servicios siempre pasan por PgBouncer (FR-010); solo las migraciones van directo a RDS, con TLS.
  database_url = "postgresql://${local.db_usuario}:${random_password.db.result}@pgbouncer.${local.dominio_interno}:6432/${local.db_nombre}"
  direct_url   = "postgresql://${local.db_usuario}:${random_password.db.result}@${aws_db_instance.principal.address}:5432/${local.db_nombre}?sslmode=require"
  # Nivel carga: lecturas de auth y catalog por un PgBouncer propio de la réplica.
  replica_url = "postgresql://${local.db_usuario}:${random_password.db.result}@pgbouncer-replica.${local.dominio_interno}:6432/${local.db_nombre}"

  valores_tf = merge(
    {
      DATABASE_URL       = local.database_url
      DIRECT_URL         = local.direct_url
      INTERNAL_API_TOKEN = random_password.interno.result
      DB_PASSWORD        = random_password.db.result
    },
    local.carga ? { DATABASE_REPLICA_URL = local.replica_url } : {},
  )
}

resource "aws_ssm_parameter" "secreto_tf" {
  for_each    = local.secretos_tf
  name        = "${local.ssm_raiz}/secretos/${each.key}"
  description = "Generado por Terraform. Usado por: ${join(", ", each.value)}"
  type        = "SecureString"
  value       = local.valores_tf[each.key]
}

# Etiqueta de imagen vigente (data-model.md `Entorno demo.image_tag`). La actualizan `elearning.sh imagenes` y el
# workflow de despliegue; Terraform solo la crea y luego la lee.
resource "aws_ssm_parameter" "image_tag" {
  name        = "${local.ssm_raiz}/image_tag"
  description = "Etiqueta (SHA corto) de las imagenes desplegadas"
  type        = "String"
  value       = var.image_tag

  lifecycle {
    ignore_changes = [value]
  }
}

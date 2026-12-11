# Variables del entorno demo (contracts/ops-cli.md «Variables»; data-model.md «Entorno demo»).

variable "region" {
  type    = string
  default = "us-east-1"

  validation {
    condition     = var.region == "us-east-1"
    error_message = "El entorno demo vive solo en us-east-1."
  }
}

variable "aws_profile" {
  description = "Perfil de AWS CLI. Vacío en GitHub Actions (credenciales OIDC)."
  type        = string
  default     = "elearning"

  validation {
    condition     = contains(["elearning", ""], var.aws_profile)
    error_message = "Solo se permite el perfil `elearning` (el perfil default es de otro proyecto)."
  }
}

variable "cuenta_aws_permitida" {
  description = "Cuenta AWS (12 dígitos) en la que se permite operar."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.cuenta_aws_permitida))
    error_message = "La cuenta AWS debe tener 12 dígitos."
  }
}

variable "encendido" {
  description = "true = entorno en línea; false = apagado (sin ALB, sin tareas, RDS detenida por el CLI)."
  type        = bool
  default     = true
}

variable "nivel" {
  description = "normal = uso diario; carga = réplicas y 2 tareas mínimas para las pruebas de k6."
  type        = string
  default     = "normal"

  validation {
    condition     = contains(["normal", "carga"], var.nivel)
    error_message = "El nivel debe ser `normal` o `carga`."
  }
}

variable "capacidad" {
  description = "spot = Fargate Spot (días de trabajo); on-demand = Fargate normal (sustentación)."
  type        = string
  default     = "spot"

  validation {
    condition     = contains(["spot", "on-demand"], var.capacidad)
    error_message = "La capacidad debe ser `spot` u `on-demand`."
  }
}

variable "apagado_borra_redis" {
  description = "true = al apagar también se borra Redis (más barato, se pierden sesiones y colas)."
  type        = bool
  default     = false
}

variable "dominio" {
  type    = string
  default = "kawsayyuyay.site"
}

variable "subdominio" {
  description = "Único hostname que esta infraestructura puede publicar en la zona."
  type        = string
  default     = "elearning"

  validation {
    condition     = var.subdominio == "elearning"
    error_message = "Solo se permite el subdominio `elearning` (la zona es compartida con otro proyecto)."
  }
}

variable "ses_destinatarios_demo" {
  description = "Correos verificados en SES (sandbox) para la demo."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for c in var.ses_destinatarios_demo : can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", c))])
    error_message = "Cada destinatario debe ser un correo válido."
  }
}

variable "culqi_webhook_basic" {
  description = "true = el webhook de Culqi exige HTTP Basic (CULQI_WEBHOOK_USER/PASSWORD en SSM)."
  type        = bool
  default     = true
}

variable "github_repo" {
  type    = string
  default = "carmen-qs/elearning-eis-unsch"
}

variable "log_retention_days" {
  type    = number
  default = 3

  validation {
    condition     = contains([1, 3, 5, 7], var.log_retention_days)
    error_message = "La retención de registros debe ser 1, 3, 5 o 7 días (≤ 7, FR-015)."
  }
}

variable "image_tag" {
  description = "Etiqueta (SHA corto) de las imágenes a desplegar; la pasa el CLI desde /elearning/demo/image_tag. Con «pendiente», los servicios quedan en 0 tareas."
  type        = string
  default     = "pendiente"

  validation {
    condition     = can(regex("^(pendiente|[0-9a-f]{7,40})$", var.image_tag))
    error_message = "La etiqueta debe ser «pendiente» o un SHA de git (7 a 40 caracteres hexadecimales)."
  }
}

variable "mail_from" {
  description = "Remitente de los correos (dominio verificado en SES)."
  type        = string
  default     = "EIS UNSCH <no-responder@kawsayyuyay.site>"
}

variable "pruebas_dkim_tokens" {
  description = "Solo para `terraform test` (proveedores simulados): tokens DKIM ficticios. En AWS real no se usa."
  type        = list(string)
  default     = []
}

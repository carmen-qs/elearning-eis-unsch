# Salidas sin secretos (contracts/ops-cli.md «Salidas»).

output "url_publica" {
  value = local.url_publica
}

output "region" {
  value = var.region
}

output "ecr_repos" {
  value = { for k, r in aws_ecr_repository.imagen : k => r.repository_url }
}

output "subredes" {
  value = aws_subnet.publica[*].id
}

output "sg_tareas" {
  value = aws_security_group.tareas.id
}

output "secretos_env" {
  description = "Nombres (no valores) de los parámetros que carga `elearning.sh secretos`."
  value       = { for k, p in aws_ssm_parameter.secreto_env : k => p.name }
}

output "tags_obligatorios" {
  value = local.tags
}

output "configuracion" {
  description = "Configuración operativa aplicada (sin secretos)."
  value = {
    encendido           = var.encendido
    nivel               = var.nivel
    nivel_carga         = local.carga
    capacidad           = var.capacidad
    apagado_borra_redis = var.apagado_borra_redis
    destinatarios_ses   = length(var.ses_destinatarios_demo)
    repositorio_github  = var.github_repo
    retencion_registros = var.log_retention_days
  }
}

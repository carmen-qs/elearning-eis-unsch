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

output "github_roles" {
  description = "ARN de los roles OIDC para los entornos de GitHub (variable AWS_ROLE_ARN de cada entorno)."
  value       = { for k, r in aws_iam_role.github : k => r.arn }
}

output "migrator" {
  description = "Lo que necesita `elearning.sh migrar` para lanzar la tarea de una vez."
  value = {
    cluster         = aws_ecs_cluster.principal.name
    task_definition = aws_ecs_task_definition.migrator.family
    subredes        = aws_subnet.publica[*].id
    grupo_seguridad = aws_security_group.tareas.id
    grupo_registros = aws_cloudwatch_log_group.contenedor["migrator"].name
  }
}

output "videos_bucket" {
  value = aws_s3_bucket.videos.id
}

output "videos_cloudfront_domain" {
  value = aws_cloudfront_distribution.videos.domain_name
}

output "videos_key_pair_id" {
  value = aws_cloudfront_public_key.video.id
}

# Encendido, apagado, nivel y capacidad (tasks.md T060; FR-006a/b, FR-007a). Proveedores simulados.

mock_provider "aws" {
  override_during = plan

  override_data {
    target = data.aws_ssm_parameter.video_llave_publica
    values = { value = "-----BEGIN PUBLIC KEY-----\nMIIBIjANprueba\n-----END PUBLIC KEY-----\n" }
  }
  override_data {
    target = data.aws_availability_zones.disponibles
    values = { names = ["us-east-1a", "us-east-1b", "us-east-1c"] }
  }
  override_resource {
    target = aws_acm_certificate.publico
    values = {
      arn = "arn:aws:acm:us-east-1:123456789012:certificate/prueba"
      domain_validation_options = [{
        domain_name           = "elearning.kawsayyuyay.site"
        resource_record_name  = "_abc.elearning.kawsayyuyay.site."
        resource_record_type  = "CNAME"
        resource_record_value = "_xyz.acm-validations.aws."
      }]
    }
  }
  override_resource {
    target = aws_lb.publico
    values = { dns_name = "elearning-demo-alb-1.us-east-1.elb.amazonaws.com", arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/elearning-demo-alb/1" }
  }
  override_resource {
    target = aws_db_instance.principal
    values = { address = "elearning-demo-pg.abc.us-east-1.rds.amazonaws.com", identifier = "elearning-demo-pg" }
  }
  override_resource {
    target = aws_iam_openid_connect_provider.github
    values = { arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" }
  }
}

mock_provider "cloudflare" {
  override_data {
    target = data.cloudflare_ip_ranges.cloudflare
    values = { ipv4_cidrs = ["173.245.48.0/20", "103.21.244.0/22"], ipv6_cidrs = [] }
  }
}

mock_provider "random" {}

variables {
  cuenta_aws_permitida   = "123456789012"
  ses_destinatarios_demo = ["demo@example.com"]
  pruebas_dkim_tokens    = ["tok1", "tok2", "tok3"]
}

run "sin_imagenes_los_servicios_quedan_en_cero" {
  command = plan

  assert {
    condition     = alltrue([for s in aws_ecs_service.servicio : s.desired_count == 0])
    error_message = "Con image_tag «pendiente» ningún servicio arranca (aún no hay imágenes ni migraciones)."
  }
}

run "encendido_normal_spot" {
  command = plan

  variables {
    image_tag = "abc1234"
  }

  assert {
    condition     = alltrue([for s in aws_ecs_service.servicio : s.desired_count == 1])
    error_message = "Encendido normal: una tarea por servicio."
  }

  assert {
    condition     = length(aws_ecs_service.servicio) == 10 && !contains(keys(aws_ecs_service.servicio), "migrator")
    error_message = "10 servicios; migrator es una tarea de una vez."
  }

  assert {
    condition     = alltrue([for s in aws_ecs_service.servicio : one(s.capacity_provider_strategy).capacity_provider == "FARGATE_SPOT"])
    error_message = "Capacidad por defecto: Fargate Spot."
  }

  assert {
    condition     = aws_appautoscaling_target.servicio["auth"].max_capacity == 3 && aws_appautoscaling_target.servicio["ai-assistant"].max_capacity == 2
    error_message = "Topes de autoescalado de servicios.json (normal)."
  }

  assert {
    condition     = length(aws_lb.publico) == 1 && length(cloudflare_dns_record.publico) == 1
    error_message = "Encendido: ALB y registro público."
  }

  assert {
    condition     = alltrue([for s in aws_ecs_service.servicio : s.deployment_circuit_breaker[0].rollback])
    error_message = "Vuelta atrás automática si un despliegue falla."
  }
}

run "apagado_conserva_datos" {
  command = plan

  variables {
    encendido = false
    image_tag = "abc1234"
  }

  assert {
    condition     = alltrue([for s in aws_ecs_service.servicio : s.desired_count == 0])
    error_message = "Apagado: 0 tareas."
  }

  assert {
    condition     = length(aws_lb.publico) == 0 && length(cloudflare_dns_record.publico) == 0
    error_message = "Apagado: sin ALB ni registro público."
  }

  assert {
    condition     = length(aws_elasticache_replication_group.principal) == 1
    error_message = "Apagado conserva Redis por defecto."
  }
}

run "apagado_puede_borrar_redis" {
  command = plan

  variables {
    encendido           = false
    apagado_borra_redis = true
  }

  assert {
    condition     = length(aws_elasticache_replication_group.principal) == 0
    error_message = "Con apagado_borra_redis, Redis se borra al apagar."
  }
}

run "nivel_carga" {
  command = plan

  variables {
    nivel     = "carga"
    image_tag = "abc1234"
  }

  assert {
    condition     = length(aws_db_instance.replica) == 1 && aws_elasticache_replication_group.principal[0].num_cache_clusters == 2
    error_message = "Carga: réplica de RDS y de Redis."
  }

  assert {
    condition     = aws_ecs_service.servicio["auth"].desired_count == 2 && aws_appautoscaling_target.servicio["auth"].max_capacity == 4
    error_message = "Carga: mínimo 2 tareas y topes de carga."
  }

  assert {
    condition     = contains(keys(aws_ecs_service.servicio), "pgbouncer-replica") && contains(keys(aws_ssm_parameter.secreto_tf), "DATABASE_REPLICA_URL")
    error_message = "Carga: PgBouncer de la réplica y DATABASE_REPLICA_URL."
  }
}

run "capacidad_on_demand" {
  command = plan

  variables {
    capacidad = "on-demand"
    image_tag = "abc1234"
  }

  assert {
    condition     = alltrue([for s in aws_ecs_service.servicio : one(s.capacity_provider_strategy).capacity_provider == "FARGATE"])
    error_message = "on-demand usa FARGATE."
  }
}

run "etiqueta_invalida" {
  command = plan

  variables {
    image_tag = "latest"
  }

  expect_failures = [var.image_tag]
}

# Next.js standalone escucha en $HOSTNAME; Fargate lo fija al nombre de la tarea y la verificación de salud
# (127.0.0.1) fallaría. web debe escuchar en todas las interfaces.
run "web_escucha_en_todas_las_interfaces" {
  command = plan

  variables {
    image_tag = "abc1234"
  }

  assert {
    condition     = local.entorno.web.HOSTNAME == "0.0.0.0"
    error_message = "web necesita HOSTNAME=0.0.0.0 para que su verificación de salud llegue a 127.0.0.1."
  }
}

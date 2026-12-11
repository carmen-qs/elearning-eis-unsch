# Tags, nombres y validaciones de variables (tasks.md T006). Proveedores simulados: no toca AWS ni Cloudflare.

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

run "tags_obligatorios" {
  command = plan

  assert {
    condition     = output.tags_obligatorios.Project == "elearning-eis" && output.tags_obligatorios.Environment == "demo"
    error_message = "Los tags Project=elearning-eis y Environment=demo son obligatorios (FR-003)."
  }
}

run "nombres_con_prefijo" {
  command = plan

  assert {
    condition     = alltrue([for r in aws_ecr_repository.imagen : startswith(r.name, "elearning/")])
    error_message = "Los repositorios de ECR deben llamarse elearning/<imagen>."
  }

  assert {
    condition     = length(aws_ecr_repository.imagen) == 11
    error_message = "Debe haber 11 repositorios (10 servicios + migrator)."
  }

  assert {
    condition = alltrue([
      for p in concat(values(aws_ssm_parameter.secreto_env), values(aws_ssm_parameter.secreto_tf)) :
      startswith(p.name, "/elearning/demo/secretos/") && p.type == "SecureString"
    ])
    error_message = "Los secretos deben ser SecureString bajo /elearning/demo/secretos/."
  }

  assert {
    condition = alltrue([
      for sg in [aws_security_group.alb, aws_security_group.tareas, aws_security_group.datos] :
      startswith(sg.name, "elearning-demo-")
    ])
    error_message = "Los grupos de seguridad deben tener el prefijo elearning-demo-."
  }

  assert {
    condition     = alltrue([for r in aws_ecr_repository.imagen : r.image_tag_mutability == "IMMUTABLE"])
    error_message = "Las etiquetas de imagen deben ser inmutables (reversión confiable)."
  }
}

run "alb_solo_desde_cloudflare" {
  command = plan

  assert {
    condition = alltrue([
      for r in aws_vpc_security_group_ingress_rule.alb_cloudflare :
      contains(["173.245.48.0/20", "103.21.244.0/22"], r.cidr_ipv4)
    ])
    error_message = "El ALB solo puede aceptar tráfico desde los rangos de Cloudflare (FR-012)."
  }

  assert {
    condition     = length(aws_vpc_security_group_ingress_rule.alb_cloudflare) == 4
    error_message = "Debe haber una regla por rango de Cloudflare y puerto (80 y 443)."
  }
}

run "webhook_basic_opcional" {
  command = plan

  variables {
    culqi_webhook_basic = false
  }

  assert {
    condition     = !contains(keys(aws_ssm_parameter.secreto_env), "CULQI_WEBHOOK_USER")
    error_message = "Sin Basic Auth no se crean los parámetros del webhook."
  }
}

run "nivel_invalido" {
  command = plan

  variables {
    nivel = "maximo"
  }

  expect_failures = [var.nivel]
}

run "capacidad_invalida" {
  command = plan

  variables {
    capacidad = "reservada"
  }

  expect_failures = [var.capacidad]
}

run "subdominio_ajeno" {
  command = plan

  variables {
    subdominio = "www"
  }

  expect_failures = [var.subdominio]
}

run "perfil_ajeno" {
  command = plan

  variables {
    aws_profile = "default"
  }

  expect_failures = [var.aws_profile]
}

run "retencion_larga" {
  command = plan

  variables {
    log_retention_days = 30
  }

  expect_failures = [var.log_retention_days]
}

run "cuenta_invalida" {
  command = plan

  variables {
    cuenta_aws_permitida = "abc"
  }

  expect_failures = [var.cuenta_aws_permitida]
}

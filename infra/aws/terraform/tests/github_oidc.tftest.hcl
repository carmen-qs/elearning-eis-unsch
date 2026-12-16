# Roles OIDC de GitHub (tasks.md T067; research.md R11; FR-028). Proveedores simulados.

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

run "tres_roles_por_entorno" {
  command = plan

  assert {
    condition     = toset(keys(aws_iam_role.github)) == toset(["deploy", "operar", "lectura"])
    error_message = "Roles deploy, operar y lectura."
  }

  assert {
    condition     = strcontains(aws_iam_role.github["operar"].assume_role_policy, "repo:carmen-qs/elearning-eis-unsch:environment:operar")
    error_message = "operar solo desde el entorno protegido `operar` del repositorio."
  }

  assert {
    condition     = strcontains(aws_iam_role.github["deploy"].assume_role_policy, "repo:carmen-qs/elearning-eis-unsch:environment:demo")
    error_message = "deploy solo desde el entorno `demo`."
  }

  assert {
    condition     = aws_iam_role_policy_attachment.github_lectura["lectura"].policy_arn == "arn:aws:iam::aws:policy/ReadOnlyAccess" && !contains(keys(aws_iam_role_policy_attachment.github_poweruser), "lectura")
    error_message = "lectura es de solo lectura."
  }
}

run "sin_repositorio_no_hay_oidc" {
  command = plan

  variables {
    github_repo = ""
  }

  assert {
    condition     = length(aws_iam_role.github) == 0 && length(aws_iam_openid_connect_provider.github) == 0
    error_message = "Sin repositorio no se crean roles de GitHub."
  }
}

# Borde y aislamiento (tasks.md T029; research.md R3, R9; FR-005, FR-012). Proveedores simulados.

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

run "dns_solo_bajo_elearning" {
  command = plan

  variables {
    image_tag = "abc1234"
  }

  assert {
    condition = alltrue([
      for r in concat(values(cloudflare_dns_record.validacion_acm), cloudflare_dns_record.dkim, cloudflare_dns_record.publico, [cloudflare_dns_record.bounce_mx, cloudflare_dns_record.bounce_spf]) :
      endswith(r.name, "elearning.kawsayyuyay.site") || endswith(r.name, "._domainkey.kawsayyuyay.site")
    ])
    error_message = "Solo se permiten registros bajo elearning.kawsayyuyay.site o los _domainkey de SES."
  }

  assert {
    condition = alltrue([
      for r in concat(values(cloudflare_dns_record.validacion_acm), cloudflare_dns_record.dkim, cloudflare_dns_record.publico, [cloudflare_dns_record.bounce_mx, cloudflare_dns_record.bounce_spf]) :
      !contains(["kawsayyuyay.site", "www.kawsayyuyay.site", "@"], r.name)
    ])
    error_message = "Nunca se tocan @ ni www (son del otro proyecto)."
  }

  assert {
    condition     = length(cloudflare_dns_record.dkim) == 3 && alltrue([for r in cloudflare_dns_record.dkim : !r.proxied])
    error_message = "Deben existir los 3 CNAME DKIM, sin proxy."
  }

  assert {
    condition     = cloudflare_dns_record.publico[0].proxied && cloudflare_dns_record.publico[0].name == "elearning.kawsayyuyay.site"
    error_message = "El nombre público va con proxy de Cloudflare."
  }

  assert {
    condition     = alltrue([for r in values(cloudflare_dns_record.validacion_acm) : !r.proxied])
    error_message = "La validación ACM va sin proxy."
  }

  assert {
    condition     = cloudflare_dns_record.bounce_mx.name == "bounce.elearning.kawsayyuyay.site" && cloudflare_dns_record.bounce_mx.type == "MX"
    error_message = "MAIL FROM en bounce.elearning con MX."
  }
}

run "alb_solo_para_el_hostname" {
  command = plan

  assert {
    condition     = aws_lb_listener.https[0].default_action[0].fixed_response[0].status_code == "404"
    error_message = "Un Host ajeno debe recibir 404."
  }

  assert {
    condition     = one(one(aws_lb_listener_rule.hostname[0].condition).host_header).values == toset(["elearning.kawsayyuyay.site"])
    error_message = "Solo el hostname del demo llega al gateway."
  }

  assert {
    condition     = aws_lb_target_group.gateway.health_check[0].path == "/healthz"
    error_message = "El ALB verifica la salud del gateway en /healthz."
  }
}

run "datos_sin_acceso_publico" {
  command = plan

  assert {
    condition     = !aws_db_instance.principal.publicly_accessible && aws_db_instance.principal.storage_encrypted
    error_message = "RDS sin acceso público y cifrado."
  }

  assert {
    condition     = aws_db_instance.principal.instance_class == "db.t4g.micro" && !aws_db_instance.principal.multi_az
    error_message = "RDS db.t4g.micro en una zona (DA-002)."
  }

  assert {
    condition     = aws_vpc_security_group_ingress_rule.datos_postgres.cidr_ipv4 == null && aws_vpc_security_group_ingress_rule.datos_redis.cidr_ipv4 == null
    error_message = "PostgreSQL y Redis solo aceptan a otro grupo de seguridad (las tareas), nunca rangos IP."
  }

  assert {
    condition     = one([for p in aws_db_parameter_group.pg16.parameter : p.value if p.name == "rds.force_ssl"]) == "1"
    error_message = "RDS exige TLS."
  }
}

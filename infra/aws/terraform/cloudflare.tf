# Registros DNS en la zona compartida (research.md R3, R9; FR-005). SOLO se crean nombres bajo `elearning` y los
# de validación/correo; nunca `@`, `www`, ajustes de zona ni reglas (el Worker y el sitio del otro proyecto no se
# tocan). Las reglas de SSL, caché y límite se crean a mano en el panel (quickstart.md §3).

data "cloudflare_zone" "principal" {
  filter = { name = var.dominio }
}

locals {
  zona_id        = data.cloudflare_zone.principal.zone_id
  validacion_acm = { for o in aws_acm_certificate.publico.domain_validation_options : o.domain_name => o }
}

# Nombre público: solo existe mientras el entorno está encendido (apagado = sin ALB ni registro).
resource "cloudflare_dns_record" "publico" {
  count   = var.encendido ? 1 : 0
  zone_id = local.zona_id
  name    = local.hostname
  type    = "CNAME"
  content = aws_lb.publico[0].dns_name
  proxied = true
  ttl     = 1
  comment = "elearning-eis demo (Terraform)"
}

# Validación del certificado ACM: sin proxy.
resource "cloudflare_dns_record" "validacion_acm" {
  # Clave fija (el hostname) para que el plan no dependa de valores que ACM conoce solo al crear.
  for_each = toset([local.hostname])
  zone_id  = local.zona_id
  name     = trimsuffix(local.validacion_acm[each.key].resource_record_name, ".")
  type     = local.validacion_acm[each.key].resource_record_type
  content  = trimsuffix(local.validacion_acm[each.key].resource_record_value, ".")
  proxied  = false
  ttl      = 300
  comment  = "elearning-eis validacion ACM (Terraform)"
}

# SES Easy DKIM: tres CNAME `<token>._domainkey`.
resource "cloudflare_dns_record" "dkim" {
  count   = 3
  zone_id = local.zona_id
  name    = "${local.dkim_tokens[count.index]}._domainkey.${var.dominio}"
  type    = "CNAME"
  content = "${local.dkim_tokens[count.index]}.dkim.amazonses.com"
  proxied = false
  ttl     = 300
  comment = "elearning-eis DKIM de SES (Terraform)"
}

# MAIL FROM propio para los rebotes: MX y SPF en bounce.elearning.
resource "cloudflare_dns_record" "bounce_mx" {
  zone_id  = local.zona_id
  name     = local.mail_from_dominio
  type     = "MX"
  content  = "feedback-smtp.${var.region}.amazonses.com"
  priority = 10
  proxied  = false
  ttl      = 300
  comment  = "elearning-eis MAIL FROM de SES (Terraform)"
}

resource "cloudflare_dns_record" "bounce_spf" {
  zone_id = local.zona_id
  name    = local.mail_from_dominio
  type    = "TXT"
  content = "\"v=spf1 include:amazonses.com ~all\""
  proxied = false
  ttl     = 300
  comment = "elearning-eis SPF de SES (Terraform)"
}

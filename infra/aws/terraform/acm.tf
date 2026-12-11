# Certificado público del origen (research.md R3): el ALB lo presenta a Cloudflare (SSL Full strict solo para
# este hostname, regla de configuración creada a mano). Validación por DNS en Cloudflare (cloudflare.tf).

resource "aws_acm_certificate" "publico" {
  domain_name       = local.hostname
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_acm_certificate_validation" "publico" {
  certificate_arn         = aws_acm_certificate.publico.arn
  validation_record_fqdns = [for r in aws_acm_certificate.publico.domain_validation_options : trimsuffix(r.resource_record_name, ".")]
  depends_on              = [cloudflare_dns_record.validacion_acm]
}

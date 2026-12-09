# Correo con Amazon SES (research.md R9). Identidad de dominio con Easy DKIM, MAIL FROM propio y, mientras la cuenta
# siga en sandbox (200 correos/24 h), los destinatarios de la demo verificados uno a uno (SES les envía un enlace).
# El acceso de producción se pide a mano (quickstart.md §7).

locals {
  mail_from_dominio = "bounce.${local.hostname}"
  # Easy DKIM: SES entrega tres tokens al crear la identidad. Con proveedores simulados (terraform test) no
  # existen y se usan los de `pruebas_dkim_tokens`.
  dkim_tokens = coalescelist(try(aws_sesv2_email_identity.dominio.dkim_signing_attributes[0].tokens, []), var.pruebas_dkim_tokens)
}

resource "aws_sesv2_email_identity" "dominio" {
  email_identity = var.dominio
}

resource "aws_sesv2_email_identity_mail_from_attributes" "dominio" {
  email_identity         = aws_sesv2_email_identity.dominio.email_identity
  mail_from_domain       = local.mail_from_dominio
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}

resource "aws_sesv2_email_identity" "destinatario" {
  for_each       = toset(var.ses_destinatarios_demo)
  email_identity = each.value
}

provider "aws" {
  region = var.region
  # En la máquina de la estudiante se usa el perfil `elearning`; en GitHub Actions (OIDC) va vacío.
  profile             = var.aws_profile != "" ? var.aws_profile : null
  allowed_account_ids = [var.cuenta_aws_permitida]

  default_tags {
    tags = local.tags
  }
}

# El token viene de CLOUDFLARE_API_TOKEN, que `elearning.sh` toma de CLOUDFLARE_DNS_API_TOKEN solo para este
# proceso (no es el token de Cloudflare Stream).
provider "cloudflare" {}

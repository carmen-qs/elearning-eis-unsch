terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Configuración parcial: `elearning.sh` pasa bucket, clave, región y perfil con -backend-config
  # (el nombre del bucket incluye el número de cuenta). Bloqueo nativo de S3, sin DynamoDB.
  backend "s3" {
    use_lockfile = true
    encrypt      = true
  }
}

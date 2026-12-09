# Bucket S3 para el estado de Terraform del entorno demo (research.md R14). Se crea una sola vez con
# `elearning.sh bootstrap` y se conserva al destruir el entorno (cuesta céntimos al mes).
# Su propio estado es local (bootstrap/terraform.tfstate, ignorado por git): solo contiene el bucket.

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

variable "cuenta_aws_permitida" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.cuenta_aws_permitida))
    error_message = "La cuenta AWS debe tener 12 dígitos."
  }
}

provider "aws" {
  region              = "us-east-1"
  profile             = "elearning"
  allowed_account_ids = [var.cuenta_aws_permitida]

  default_tags {
    tags = {
      Project     = "elearning-eis"
      Environment = "demo"
      ManagedBy   = "terraform"
    }
  }
}

resource "aws_s3_bucket" "estado" {
  bucket = "elearning-eis-tfstate-${var.cuenta_aws_permitida}"
}

resource "aws_s3_bucket_versioning" "estado" {
  bucket = aws_s3_bucket.estado.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "estado" {
  bucket = aws_s3_bucket.estado.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "estado" {
  bucket                  = aws_s3_bucket.estado.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Versiones viejas del estado: se borran a los 30 días para no acumular.
resource "aws_s3_bucket_lifecycle_configuration" "estado" {
  bucket = aws_s3_bucket.estado.id
  rule {
    id     = "versiones-antiguas"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 30
    }
  }
}

# Solo conexiones cifradas.
resource "aws_s3_bucket_policy" "estado" {
  bucket = aws_s3_bucket.estado.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "SoloTLS"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.estado.arn, "${aws_s3_bucket.estado.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

output "bucket" {
  value = aws_s3_bucket.estado.bucket
}

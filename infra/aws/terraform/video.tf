# Video de las clases en S3 privado, entregado por CloudFront con URLs firmadas (spec 015, research.md R12).
#  - El navegador sube directo al bucket con URLs prefirmadas por catalog (CORS de un solo origen).
#  - El alumno reproduce por CloudFront con URLs firmadas por progress (grupo de llaves de confianza).
#  - El bucket solo se lee a través de CloudFront (OAC); nada es público.
# Costo: S3 ≈ US$ 0,023/GB-mes; CloudFront dentro del nivel gratuito permanente (1 TB y 10 M peticiones al mes).

locals {
  videos_bucket = "${local.prefijo}-videos-${var.cuenta_aws_permitida}"
}

resource "aws_s3_bucket" "videos" {
  bucket = local.videos_bucket
  # «destruir» borra también los videos (FR-024): el demo no guarda nada que no pueda volver a subirse.
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "videos" {
  bucket                  = aws_s3_bucket.videos.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "videos" {
  bucket = aws_s3_bucket.videos.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "videos" {
  bucket = aws_s3_bucket.videos.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "videos" {
  bucket = aws_s3_bucket.videos.id
  rule {
    id     = "abortar-subidas-abandonadas"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

resource "aws_s3_bucket_cors_configuration" "videos" {
  bucket = aws_s3_bucket.videos.id
  cors_rule {
    allowed_methods = ["PUT", "GET", "HEAD"]
    allowed_origins = [local.url_publica]
    allowed_headers = ["*"]
    expose_headers  = ["ETag"]
    max_age_seconds = 3600
  }
}

resource "aws_cloudfront_origin_access_control" "videos" {
  name                              = "${local.prefijo}-videos"
  description                       = "CloudFront lee el bucket de video del demo"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# La llave pública la publica `elearning.sh llave-video` en SSM; la privada nunca pasa por Terraform ni por el estado.
data "aws_ssm_parameter" "video_llave_publica" {
  name = "${local.ssm_raiz}/video/llave-publica"
}

resource "aws_cloudfront_public_key" "video" {
  name        = "${local.prefijo}-video"
  comment     = "Firma de URLs de video (progress)"
  encoded_key = data.aws_ssm_parameter.video_llave_publica.value

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_cloudfront_key_group" "video" {
  name    = "${local.prefijo}-video"
  comment = "Llaves de confianza para las URLs firmadas de video"
  items   = [aws_cloudfront_public_key.video.id]
}

# Subtítulos con <track crossorigin>: el navegador exige CORS también en la respuesta de CloudFront.
resource "aws_cloudfront_response_headers_policy" "videos_cors" {
  name    = "${local.prefijo}-videos-cors"
  comment = "CORS de lectura para el reproductor del demo"

  cors_config {
    access_control_allow_credentials = false
    origin_override                  = true
    access_control_max_age_sec       = 3600

    access_control_allow_headers {
      items = ["*"]
    }
    access_control_allow_methods {
      items = ["GET", "HEAD"]
    }
    access_control_allow_origins {
      items = [local.url_publica]
    }
  }
}

data "aws_cloudfront_cache_policy" "optimizada" {
  name = "Managed-CachingOptimized"
}

resource "aws_cloudfront_distribution" "videos" {
  enabled         = true
  comment         = "${local.prefijo} videos"
  price_class     = "PriceClass_100"
  is_ipv6_enabled = true
  http_version    = "http2and3"

  origin {
    origin_id                = "s3-videos"
    domain_name              = aws_s3_bucket.videos.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.videos.id
  }

  default_cache_behavior {
    target_origin_id           = "s3-videos"
    viewer_protocol_policy     = "https-only"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimizada.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.videos_cors.id
    trusted_key_groups         = [aws_cloudfront_key_group.video.id]
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # Sin alias: dominio *.cloudfront.net con su certificado; no se toca la zona compartida de Cloudflare.
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

resource "aws_s3_bucket_policy" "videos" {
  bucket = aws_s3_bucket.videos.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "SoloCloudFrontDelDemo"
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.videos.arn}/videos/*"
      Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.videos.arn } }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.videos]
}

# Permisos de tarea (IAM mínimo). progress no necesita S3: firma localmente con la llave privada.
# s3:ListBucket (limitado a videos/) hace que un objeto inexistente responda 404 y no 403.
locals {
  listar_videos = {
    Sid       = "ListarSoloVideos"
    Effect    = "Allow"
    Action    = "s3:ListBucket"
    Resource  = aws_s3_bucket.videos.arn
    Condition = { StringLike = { "s3:prefix" = ["videos/*"] } }
  }
}

resource "aws_iam_role_policy" "tarea_video_catalog" {
  name = "video-s3"
  role = aws_iam_role.tarea["catalog"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "SubirYBorrarVideos"
        Effect = "Allow"
        Action = [
          "s3:PutObject",
          "s3:GetObject",
          "s3:DeleteObject",
          "s3:AbortMultipartUpload",
          "s3:ListMultipartUploadParts",
        ]
        Resource = "${aws_s3_bucket.videos.arn}/videos/*"
      },
      {
        Sid      = "ListarSubidasEnCurso"
        Effect   = "Allow"
        Action   = "s3:ListBucketMultipartUploads"
        Resource = aws_s3_bucket.videos.arn
      },
      local.listar_videos,
    ]
  })
}

resource "aws_iam_role_policy" "tarea_video_ai" {
  name = "video-s3"
  role = aws_iam_role.tarea["ai-assistant"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "LeerVideosYSubtitulos"
        Effect   = "Allow"
        Action   = "s3:GetObject"
        Resource = "${aws_s3_bucket.videos.arn}/videos/*"
      },
      {
        Sid      = "EscribirSoloSubtitulos"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.videos.arn}/videos/*/captions.es.vtt"
      },
      local.listar_videos,
    ]
  })
}

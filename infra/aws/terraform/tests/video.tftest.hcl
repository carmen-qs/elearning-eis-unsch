# Video en S3 + CloudFront (spec 015, tasks.md T060; contracts/ops-cli-terraform.md). Proveedores simulados:
# no toca AWS ni Cloudflare.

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
  override_resource {
    target = aws_s3_bucket.videos
    values = {
      id                          = "elearning-demo-videos-123456789012"
      arn                         = "arn:aws:s3:::elearning-demo-videos-123456789012"
      bucket_regional_domain_name = "elearning-demo-videos-123456789012.s3.us-east-1.amazonaws.com"
    }
  }
  override_resource {
    target = aws_cloudfront_distribution.videos
    values = {
      arn         = "arn:aws:cloudfront::123456789012:distribution/EPRUEBA"
      domain_name = "dprueba.cloudfront.net"
    }
  }
  override_resource {
    target = aws_cloudfront_public_key.video
    values = { id = "KPRUEBA" }
  }
  override_resource {
    target = aws_cloudfront_key_group.video
    values = { id = "GPRUEBA" }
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
  image_tag              = "abc1234"
}

run "bucket_privado_y_borrable" {
  command = plan

  assert {
    condition = alltrue([
      aws_s3_bucket_public_access_block.videos.block_public_acls,
      aws_s3_bucket_public_access_block.videos.block_public_policy,
      aws_s3_bucket_public_access_block.videos.ignore_public_acls,
      aws_s3_bucket_public_access_block.videos.restrict_public_buckets,
    ])
    error_message = "El bucket de video no puede tener acceso público."
  }

  assert {
    condition     = aws_s3_bucket.videos.force_destroy
    error_message = "force_destroy = true: «destruir» debe borrar también los videos (FR-024)."
  }

  assert {
    condition     = one(aws_s3_bucket_ownership_controls.videos.rule).object_ownership == "BucketOwnerEnforced"
    error_message = "Propietario del bucket forzado (sin ACL)."
  }

  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.videos.rule).apply_server_side_encryption_by_default).sse_algorithm == "AES256"
    error_message = "Cifrado SSE-S3 en reposo."
  }

  assert {
    condition     = one([for r in aws_s3_bucket_lifecycle_configuration.videos.rule : r.abort_incomplete_multipart_upload[0].days_after_initiation]) == 1
    error_message = "Las subidas multipart abandonadas se abortan al día."
  }
}

run "politica_solo_para_cloudfront" {
  command = plan

  assert {
    condition = alltrue([
      for s in jsondecode(aws_s3_bucket_policy.videos.policy).Statement :
      s.Principal == { Service = "cloudfront.amazonaws.com" } &&
      s.Action == "s3:GetObject" &&
      s.Condition.StringEquals["AWS:SourceArn"] == "arn:aws:cloudfront::123456789012:distribution/EPRUEBA"
    ])
    error_message = "La política del bucket solo permite s3:GetObject al servicio CloudFront de esta distribución."
  }
}

run "cors_de_un_solo_origen" {
  command = plan

  assert {
    condition     = one(aws_s3_bucket_cors_configuration.videos.cors_rule).allowed_origins == toset(["https://elearning.kawsayyuyay.site"])
    error_message = "CORS del bucket: solo el origen público del demo."
  }

  assert {
    condition     = contains(one(aws_s3_bucket_cors_configuration.videos.cors_rule).expose_headers, "ETag")
    error_message = "La subida multipart necesita leer el ETag de cada parte."
  }

  assert {
    condition     = one(one(aws_cloudfront_response_headers_policy.videos_cors.cors_config).access_control_allow_origins).items == toset(["https://elearning.kawsayyuyay.site"])
    error_message = "CORS de CloudFront (subtítulos <track>): solo el origen público del demo."
  }
}

run "iam_minimo" {
  command = plan

  assert {
    condition = alltrue(flatten([
      for p in [aws_iam_role_policy.tarea_video_catalog.policy, aws_iam_role_policy.tarea_video_ai.policy] : [
        for s in jsondecode(p).Statement : [
          for a in flatten([s.Action]) : !contains(["s3:*", "s3:DeleteBucket", "s3:PutBucketPolicy"], a)
        ]
      ]
    ]))
    error_message = "IAM de video sin s3:*, DeleteBucket ni cambios de política."
  }

  assert {
    condition = alltrue(flatten([
      for p in [aws_iam_role_policy.tarea_video_catalog.policy, aws_iam_role_policy.tarea_video_ai.policy] : [
        for s in jsondecode(p).Statement : [
          for r in flatten([s.Resource]) : startswith(r, "arn:aws:s3:::elearning-demo-videos-123456789012")
        ]
      ]
    ]))
    error_message = "Los permisos de video solo cubren el bucket de video."
  }

  assert {
    condition = alltrue([
      for s in jsondecode(aws_iam_role_policy.tarea_video_ai.policy).Statement :
      !contains(flatten([s.Action]), "s3:PutObject") || s.Resource == "arn:aws:s3:::elearning-demo-videos-123456789012/videos/*/captions.es.vtt"
    ])
    error_message = "ai-assistant solo escribe los subtítulos, nunca el video."
  }
}

run "distribucion_firmada_sin_alias" {
  command = plan

  assert {
    condition     = try(length(aws_cloudfront_distribution.videos.aliases), 0) == 0
    error_message = "Sin alias: la distribución usa *.cloudfront.net y no toca la zona compartida."
  }

  assert {
    condition     = one(one(aws_cloudfront_distribution.videos.default_cache_behavior).trusted_key_groups) == "GPRUEBA"
    error_message = "Solo URLs firmadas con el grupo de llaves del demo."
  }

  assert {
    condition     = one(aws_cloudfront_distribution.videos.default_cache_behavior).viewer_protocol_policy == "https-only"
    error_message = "Video solo por HTTPS."
  }

  assert {
    condition     = aws_cloudfront_distribution.videos.price_class == "PriceClass_100"
    error_message = "PriceClass_100 (la más barata)."
  }

  assert {
    condition     = aws_cloudfront_origin_access_control.videos.signing_behavior == "always" && aws_cloudfront_origin_access_control.videos.origin_access_control_origin_type == "s3"
    error_message = "CloudFront firma siempre sus lecturas al bucket (OAC)."
  }
}

run "servicios_usan_s3_y_cloudfront" {
  command = plan

  assert {
    condition = (
      local.entorno.catalog.VIDEO_STORAGE == "s3" &&
      local.entorno.catalog.S3_BUCKET == "elearning-demo-videos-123456789012" &&
      local.entorno.progress.VIDEO_SIGNER == "cloudfront" &&
      local.entorno.progress.CLOUDFRONT_DOMAIN == "dprueba.cloudfront.net" &&
      local.entorno.progress.CLOUDFRONT_KEY_PAIR_ID == "KPRUEBA" &&
      local.entorno["ai-assistant"].CAPTIONS_PROVIDER == "storage" &&
      local.entorno["ai-assistant"].TRANSCRIBER == "groq"
    )
    error_message = "catalog guarda en S3, progress firma con CloudFront y ai-assistant transcribe desde S3."
  }

  assert {
    condition     = contains([for s in local.secretos_de.progress : s.name], "CLOUDFRONT_PRIVATE_KEY")
    error_message = "progress recibe la llave privada de firma desde SSM."
  }

  assert {
    condition     = length([for k in keys(local.secretos_env) : k if startswith(k, "CLOUDFLARE_")]) == 0
    error_message = "Sin secretos de Cloudflare Stream (FR-025)."
  }

  assert {
    condition     = !contains(keys(local.secretos_env), "CLOUDFRONT_PRIVATE_KEY")
    error_message = "La llave de firma no viene de .env (la genera «llave-video»)."
  }
}

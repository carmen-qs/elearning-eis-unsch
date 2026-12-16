# ECS Fargate (research.md R1, R2, R17): un clúster, Cloud Map privado `elearning.internal`, una definición de tarea
# y un servicio por contenedor, más la tarea de una vez `migrator`. Capacidad Spot por defecto (variable
# `capacidad`); la migración siempre on-demand. Despliegue con circuit breaker y vuelta atrás automática.

resource "aws_ecs_cluster" "principal" {
  name = local.prefijo

  setting {
    name  = "containerInsights"
    value = "disabled"
  }
}

resource "aws_ecs_cluster_capacity_providers" "principal" {
  cluster_name       = aws_ecs_cluster.principal.name
  capacity_providers = ["FARGATE", "FARGATE_SPOT"]
}

resource "aws_service_discovery_private_dns_namespace" "interno" {
  name = local.dominio_interno
  vpc  = aws_vpc.principal.id
}

resource "aws_service_discovery_service" "servicio" {
  for_each = { for k, v in local.servicios_ecs : k => v if v.descubrimiento }
  name     = each.key

  dns_config {
    namespace_id   = aws_service_discovery_private_dns_namespace.interno.id
    routing_policy = "MULTIVALUE"
    dns_records {
      type = "A"
      ttl  = 10
    }
  }
}

resource "aws_cloudwatch_log_group" "contenedor" {
  for_each          = setunion(toset(keys(local.servicios_ecs)), toset(["migrator"]))
  name              = "/ecs/${local.prefijo}/${each.key}"
  retention_in_days = var.log_retention_days
}

locals {
  interno = { for k, v in local.servicios : k => "http://${k}.${local.dominio_interno}:${v.puerto}" }

  entorno_comun = {
    NODE_ENV  = "production"
    LOG_LEVEL = "info"
    REDIS_URL = local.redis_url
  }

  # Configuración no secreta por contenedor (data-model.md §4, origen `cfg`). Ningún ALLOW_FAKE_* (FR-018).
  entorno = {
    web = {
      NODE_ENV             = "production"
      GATEWAY_INTERNAL_URL = "http://gateway.${local.dominio_interno}"
      # Next.js standalone escucha en $HOSTNAME, que Fargate fija al nombre de la tarea: sin esto la
      # verificación de salud (127.0.0.1) falla y el circuit breaker revierte el despliegue.
      HOSTNAME = "0.0.0.0"
    }
    gateway = {}
    pgbouncer = {
      DB_HOST = aws_db_instance.principal.address
      DB_PORT = "5432"
      DB_USER = local.db_usuario
      DB_NAME = local.db_nombre
    }
    "pgbouncer-replica" = {
      DB_HOST = local.carga ? aws_db_instance.replica[0].address : ""
      DB_PORT = "5432"
      DB_USER = local.db_usuario
      DB_NAME = local.db_nombre
    }
    auth = merge(local.entorno_comun, {
      PUBLIC_WEB_URL     = local.url_publica
      COOKIE_SECURE      = "true"
      TRUSTED_PROXY_HOPS = "1"
      # Spec 017: auth consulta los cursos activos de un docente antes de quitarle el rol.
      CATALOG_BASE_URL = local.interno.catalog
    })
    catalog = merge(local.entorno_comun, {
      AUTH_JWKS_URL      = "${local.interno.auth}/.well-known/jwks.json"
      PUBLIC_BASE_URL    = local.url_publica
      CDN_PURGER         = "log"
      ENROLLMENT_CHECKER = "projected"
      # Spec 015: video en S3 (credenciales del rol de tarea, sin llaves de acceso).
      VIDEO_STORAGE = "s3"
      S3_BUCKET     = aws_s3_bucket.videos.id
      S3_REGION     = var.region
    })
    purchase = merge(local.entorno_comun, {
      AUTH_JWKS_URL    = "${local.interno.auth}/.well-known/jwks.json"
      CATALOG_BASE_URL = local.interno.catalog
      PAYMENT_GATEWAY  = "culqi"
    })
    progress = merge(local.entorno_comun, {
      AUTH_JWKS_URL          = "${local.interno.auth}/.well-known/jwks.json"
      CATALOG_BASE_URL       = local.interno.catalog
      VIDEO_SIGNER           = "cloudfront"
      CLOUDFRONT_DOMAIN      = aws_cloudfront_distribution.videos.domain_name
      CLOUDFRONT_KEY_PAIR_ID = aws_cloudfront_public_key.video.id
    })
    certificate = merge(local.entorno_comun, {
      AUTH_JWKS_URL    = "${local.interno.auth}/.well-known/jwks.json"
      AUTH_BASE_URL    = local.interno.auth
      CATALOG_BASE_URL = local.interno.catalog
      PUBLIC_WEB_URL   = local.url_publica
      PDF_STORAGE      = "database"
    })
    ai-assistant = merge(local.entorno_comun, {
      AUTH_JWKS_URL       = "${local.interno.auth}/.well-known/jwks.json"
      CATALOG_BASE_URL    = local.interno.catalog
      EMBEDDING_PROVIDER  = "local"
      EMBEDDING_CACHE_DIR = "/models"
      LLM_PROVIDER        = "openai"
      # Spec 015: subtítulos desde S3, transcritos con Groq Whisper (usa LLM_API_KEY si LLM_BASE_URL es de Groq).
      CAPTIONS_PROVIDER = "storage"
      TRANSCRIBER       = "groq"
      S3_BUCKET         = aws_s3_bucket.videos.id
      S3_REGION         = var.region
    })
    notification-worker = merge(local.entorno_comun, {
      AUTH_BASE_URL    = local.interno.auth
      CATALOG_BASE_URL = local.interno.catalog
      PUBLIC_WEB_URL   = local.url_publica
      EMAIL_SENDER     = "ses"
      SES_REGION       = var.region
      MAIL_FROM        = var.mail_from
    })
  }

  parametros = merge(
    { for k, p in aws_ssm_parameter.secreto_env : k => p.arn },
    { for k, p in aws_ssm_parameter.secreto_tf : k => p.arn },
    { for k in keys(local.secretos_externos) : k => "arn:aws:ssm:${var.region}:${var.cuenta_aws_permitida}:parameter${local.ssm_raiz}/secretos/${k}" },
  )
  usuarios = merge(local.secretos_env, local.secretos_tf, local.secretos_externos)
  secretos_de = {
    for s in setunion(toset(keys(local.servicios_ecs)), toset(["migrator"])) : s => [
      for nombre, usuarios in local.usuarios : { name = nombre, valueFrom = local.parametros[nombre] }
      if contains(usuarios, s)
    ]
  }

  # Verificación de salud dentro del contenedor (las imágenes de Node no traen curl).
  salud_de = {
    for k, v in local.servicios_ecs : k => (
      k == "gateway" ? ["CMD-SHELL", "wget -q -O /dev/null http://127.0.0.1/healthz || exit 1"] :
      v.salud == "" ? null :
      ["CMD-SHELL", "node -e \"fetch('http://127.0.0.1:${v.puerto}${v.salud}').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))\""]
    )
  }
}

resource "aws_ecs_task_definition" "servicio" {
  for_each                 = local.servicios_ecs
  family                   = "${local.prefijo}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memoria
  execution_role_arn       = aws_iam_role.ejecucion.arn
  task_role_arn            = aws_iam_role.tarea[local.imagen_de[each.key]].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([merge(
    {
      name         = each.key
      image        = "${aws_ecr_repository.imagen[local.imagen_de[each.key]].repository_url}:${var.image_tag}"
      essential    = true
      stopTimeout  = 30
      portMappings = [{ containerPort = each.value.puerto, protocol = "tcp" }]
      environment  = [for n, v in merge({ PORT = tostring(each.value.puerto) }, local.entorno[each.key]) : { name = n, value = v }]
      secrets      = local.secretos_de[each.key]
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.contenedor[each.key].name
          awslogs-region        = var.region
          awslogs-stream-prefix = each.key
        }
      }
    },
    local.salud_de[each.key] == null ? {} : {
      healthCheck = { command = local.salud_de[each.key], interval = 15, timeout = 5, retries = 3, startPeriod = 60 }
    },
  )])
}

resource "aws_ecs_task_definition" "migrator" {
  family                   = "${local.prefijo}-migrator"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.ejecucion.arn
  task_role_arn            = aws_iam_role.tarea["migrator"].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name      = "migrator"
    image     = "${aws_ecr_repository.imagen["migrator"].repository_url}:${var.image_tag}"
    essential = true
    secrets   = local.secretos_de["migrator"]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.contenedor["migrator"].name
        awslogs-region        = var.region
        awslogs-stream-prefix = "migrator"
      }
    }
  }])
}

resource "aws_ecs_service" "servicio" {
  for_each               = local.servicios_ecs
  name                   = each.key
  cluster                = aws_ecs_cluster.principal.id
  task_definition        = aws_ecs_task_definition.servicio[each.key].arn
  desired_count          = local.minimo_tareas
  force_new_deployment   = true
  enable_execute_command = false
  propagate_tags         = "SERVICE"

  health_check_grace_period_seconds = each.key == "gateway" && var.encendido ? 60 : null

  capacity_provider_strategy {
    capacity_provider = var.capacidad == "spot" ? "FARGATE_SPOT" : "FARGATE"
    weight            = 1
  }

  network_configuration {
    subnets          = aws_subnet.publica[*].id
    security_groups  = [aws_security_group.tareas.id]
    assign_public_ip = true
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  dynamic "service_registries" {
    for_each = each.value.descubrimiento ? [1] : []
    content {
      registry_arn = aws_service_discovery_service.servicio[each.key].arn
    }
  }

  dynamic "load_balancer" {
    for_each = each.key == "gateway" && var.encendido ? [1] : []
    content {
      target_group_arn = aws_lb_target_group.gateway.arn
      container_name   = "gateway"
      container_port   = each.value.puerto
    }
  }

  depends_on = [aws_ecs_cluster_capacity_providers.principal, aws_lb_listener_rule.hostname]
}

# Autoescalado por CPU con tope (FR-008): mínimo 1 (2 en carga), máximo según servicios.json.
resource "aws_appautoscaling_target" "servicio" {
  for_each           = local.servicios_ecs
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.principal.name}/${aws_ecs_service.servicio[each.key].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = local.minimo_tareas
  max_capacity       = local.servicios_activos ? (local.carga ? each.value.tope_carga : each.value.tope_normal) : 0
}

resource "aws_appautoscaling_policy" "cpu" {
  for_each           = local.servicios_ecs
  name               = "${local.prefijo}-${each.key}-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.servicio[each.key].service_namespace
  resource_id        = aws_appautoscaling_target.servicio[each.key].resource_id
  scalable_dimension = aws_appautoscaling_target.servicio[each.key].scalable_dimension

  target_tracking_scaling_policy_configuration {
    target_value       = 60
    scale_in_cooldown  = 120
    scale_out_cooldown = 60
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}

# Gateway: además de CPU, escala por peticiones por tarea en el ALB (solo encendido, cuando existe el ALB).
resource "aws_appautoscaling_policy" "gateway_peticiones" {
  count              = var.encendido ? 1 : 0
  name               = "${local.prefijo}-gateway-peticiones"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.servicio["gateway"].service_namespace
  resource_id        = aws_appautoscaling_target.servicio["gateway"].resource_id
  scalable_dimension = aws_appautoscaling_target.servicio["gateway"].scalable_dimension

  target_tracking_scaling_policy_configuration {
    target_value       = 500
    scale_in_cooldown  = 120
    scale_out_cooldown = 60
    predefined_metric_specification {
      predefined_metric_type = "ALBRequestCountPerTarget"
      resource_label         = "${aws_lb.publico[0].arn_suffix}/${aws_lb_target_group.gateway.arn_suffix}"
    }
  }
}

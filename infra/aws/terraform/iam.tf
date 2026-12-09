# Roles de las tareas ECS (data-model.md §3).
#  - Ejecución (compartido): descargar imágenes de ECR, escribir registros y leer los secretos de SSM.
#  - Tarea (uno por contenedor): lo que el código hace en AWS. Solo notification-worker envía correo por SES.

locals {
  confianza_ecs = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role" "ejecucion" {
  name               = "${local.prefijo}-ejecucion"
  assume_role_policy = local.confianza_ecs
}

resource "aws_iam_role_policy_attachment" "ejecucion_ecs" {
  role       = aws_iam_role.ejecucion.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "ejecucion_ssm" {
  name = "leer-secretos"
  role = aws_iam_role.ejecucion.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "LeerSecretosDelDemo"
      Effect   = "Allow"
      Action   = ["ssm:GetParameters", "ssm:GetParameter"]
      Resource = "arn:aws:ssm:${var.region}:${var.cuenta_aws_permitida}:parameter${local.ssm_raiz}/*"
    }]
  })
}

resource "aws_iam_role" "tarea" {
  for_each           = local.imagenes
  name               = "${local.prefijo}-tarea-${each.key}"
  assume_role_policy = local.confianza_ecs
}

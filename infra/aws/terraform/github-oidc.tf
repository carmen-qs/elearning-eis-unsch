# GitHub Actions sin llaves de larga duración (research.md R11, FR-028): OIDC con tres roles, cada uno limitado a un
# entorno protegido de GitHub del repositorio:
#   - elearning-github-deploy  (entorno `demo`):    publica imágenes, migra y despliega.
#   - elearning-github-operar  (entorno `operar`, con revisor obligatorio): encender, apagar, nivel, capacidad.
#   - elearning-github-lectura (entorno `lectura`): estado y plan, solo lectura.
# `destruir` nunca se ofrece desde GitHub. Este archivo no se crea si `github_repo` está vacío.

locals {
  github_activo = var.github_repo != ""
  github_roles = local.github_activo ? {
    deploy  = "demo"
    operar  = "operar"
    lectura = "lectura"
  } : {}
}

resource "aws_iam_openid_connect_provider" "github" {
  count          = local.github_activo ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "github" {
  for_each             = local.github_roles
  name                 = "elearning-github-${each.key}"
  max_session_duration = 3600
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = aws_iam_openid_connect_provider.github[0].arn }
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = "repo:${var.github_repo}:environment:${each.value}"
        }
      }
    }]
  })
}

# Lectura: ver el estado y hacer `plan` (incluye leer el estado de Terraform en el bucket).
resource "aws_iam_role_policy_attachment" "github_lectura" {
  for_each   = local.github_activo ? toset(["lectura"]) : toset([])
  role       = aws_iam_role.github[each.key].name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

# Deploy y operar ejecutan `terraform apply` del demo: PowerUser más IAM restringido a los roles del demo.
# Riesgo aceptado (cuenta compartida): mitigado por el entorno protegido con revisor y la guardia del CLI.
resource "aws_iam_role_policy_attachment" "github_poweruser" {
  for_each   = local.github_activo ? toset(["deploy", "operar"]) : toset([])
  role       = aws_iam_role.github[each.key].name
  policy_arn = "arn:aws:iam::aws:policy/PowerUserAccess"
}

resource "aws_iam_role_policy" "github_iam_demo" {
  for_each = local.github_activo ? toset(["deploy", "operar"]) : toset([])
  name     = "iam-solo-del-demo"
  role     = aws_iam_role.github[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "RolesDelDemo"
        Effect = "Allow"
        Action = ["iam:*"]
        Resource = [
          "arn:aws:iam::${var.cuenta_aws_permitida}:role/${local.prefijo}-*",
          "arn:aws:iam::${var.cuenta_aws_permitida}:role/elearning-github-*",
          "arn:aws:iam::${var.cuenta_aws_permitida}:oidc-provider/token.actions.githubusercontent.com",
        ]
      },
      {
        Sid      = "RolesVinculadosDeServicio"
        Effect   = "Allow"
        Action   = ["iam:CreateServiceLinkedRole"]
        Resource = "*"
      },
    ]
  })
}

# Registro de imágenes (research.md R10): etiquetas inmutables con el SHA del commit, escaneo al subir y solo
# las últimas 3 versiones. `force_delete` para que destruir no se bloquee por imágenes.

resource "aws_ecr_repository" "imagen" {
  for_each             = local.imagenes
  name                 = "elearning/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "imagen" {
  for_each   = aws_ecr_repository.imagen
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Conservar las ultimas 3 imagenes"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 3
      }
      action = { type = "expire" }
    }]
  })
}

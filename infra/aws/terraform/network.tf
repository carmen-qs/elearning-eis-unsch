# Red propia del demo (research.md R1): subredes públicas sin NAT; las tareas tienen IP pública para salir a
# Internet (Groq, Culqi, Cloudflare Stream, SES, ECR) y los grupos de seguridad cierran la entrada.

data "aws_availability_zones" "disponibles" {
  state = "available"
}

# Rangos IP públicos de Cloudflare: el balanceador solo acepta tráfico desde ellos (FR-012).
data "cloudflare_ip_ranges" "cloudflare" {}

locals {
  zonas = slice(data.aws_availability_zones.disponibles.names, 0, 2)
}

resource "aws_vpc" "principal" {
  cidr_block           = "10.40.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = "${local.prefijo}-vpc" }
}

resource "aws_internet_gateway" "principal" {
  vpc_id = aws_vpc.principal.id
  tags   = { Name = "${local.prefijo}-igw" }
}

resource "aws_subnet" "publica" {
  count             = 2
  vpc_id            = aws_vpc.principal.id
  cidr_block        = cidrsubnet(aws_vpc.principal.cidr_block, 4, count.index)
  availability_zone = local.zonas[count.index]
  tags              = { Name = "${local.prefijo}-publica-${count.index}" }
}

resource "aws_route_table" "publica" {
  vpc_id = aws_vpc.principal.id
  tags   = { Name = "${local.prefijo}-rutas-publicas" }

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.principal.id
  }
}

resource "aws_route_table_association" "publica" {
  count          = 2
  subnet_id      = aws_subnet.publica[count.index].id
  route_table_id = aws_route_table.publica.id
}

# Balanceador: 80/443 solo desde Cloudflare.
resource "aws_security_group" "alb" {
  name        = "${local.prefijo}-alb"
  description = "ALB: solo trafico desde Cloudflare"
  vpc_id      = aws_vpc.principal.id
  tags        = { Name = "${local.prefijo}-alb" }
}

resource "aws_vpc_security_group_ingress_rule" "alb_cloudflare" {
  for_each = {
    for par in setproduct(data.cloudflare_ip_ranges.cloudflare.ipv4_cidrs, [80, 443]) :
    "${par[0]}-${par[1]}" => { cidr = par[0], puerto = par[1] }
  }
  security_group_id = aws_security_group.alb.id
  cidr_ipv4         = each.value.cidr
  from_port         = each.value.puerto
  to_port           = each.value.puerto
  ip_protocol       = "tcp"
  description       = "Cloudflare"
}

resource "aws_vpc_security_group_egress_rule" "alb_a_tareas" {
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.tareas.id
  ip_protocol                  = "tcp"
  from_port                    = 0
  to_port                      = 65535
  description                  = "Hacia las tareas"
}

# Tareas: entrada solo desde el ALB y entre tareas; salida a Internet.
resource "aws_security_group" "tareas" {
  name        = "${local.prefijo}-tareas"
  description = "Tareas ECS: entrada desde el ALB y entre tareas"
  vpc_id      = aws_vpc.principal.id
  tags        = { Name = "${local.prefijo}-tareas" }
}

resource "aws_vpc_security_group_ingress_rule" "tareas_desde_alb" {
  security_group_id            = aws_security_group.tareas.id
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = local.servicios.gateway.puerto
  to_port                      = local.servicios.gateway.puerto
  description                  = "ALB al gateway"
}

resource "aws_vpc_security_group_ingress_rule" "tareas_entre_si" {
  security_group_id            = aws_security_group.tareas.id
  referenced_security_group_id = aws_security_group.tareas.id
  ip_protocol                  = "tcp"
  from_port                    = 0
  to_port                      = 65535
  description                  = "Entre tareas"
}

resource "aws_vpc_security_group_egress_rule" "tareas_internet" {
  security_group_id = aws_security_group.tareas.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
  description       = "Salida a Internet y a la VPC"
}

# Datos: PostgreSQL y Redis solo desde las tareas (nunca desde Internet).
resource "aws_security_group" "datos" {
  name        = "${local.prefijo}-datos"
  description = "RDS y ElastiCache: solo desde las tareas"
  vpc_id      = aws_vpc.principal.id
  tags        = { Name = "${local.prefijo}-datos" }
}

resource "aws_vpc_security_group_ingress_rule" "datos_postgres" {
  security_group_id            = aws_security_group.datos.id
  referenced_security_group_id = aws_security_group.tareas.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "PostgreSQL desde tareas"
}

resource "aws_vpc_security_group_ingress_rule" "datos_redis" {
  security_group_id            = aws_security_group.datos.id
  referenced_security_group_id = aws_security_group.tareas.id
  ip_protocol                  = "tcp"
  from_port                    = 6379
  to_port                      = 6379
  description                  = "Redis desde tareas"
}

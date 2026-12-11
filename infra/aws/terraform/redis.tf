# Redis 7 administrado (ElastiCache OSS, research.md R5): cache.t4g.micro; réplica solo en nivel carga.
# Apagado: se conserva (≈ US$ 0,38/día) salvo `apagado_borra_redis = true` (Redis solo guarda caché y colas
# efímeras; las sesiones activas se pierden).
# Sin TLS en tránsito: los servicios usan redis:// y el grupo de seguridad solo admite a las tareas.

resource "aws_elasticache_subnet_group" "principal" {
  name       = "${local.prefijo}-redis"
  subnet_ids = aws_subnet.publica[*].id
}

resource "aws_elasticache_replication_group" "principal" {
  count                      = var.encendido || !var.apagado_borra_redis ? 1 : 0
  replication_group_id       = "${local.prefijo}-redis"
  description                = "Redis del demo e-learning EIS"
  engine                     = "redis"
  engine_version             = "7.1"
  node_type                  = "cache.t4g.micro"
  num_cache_clusters         = local.carga ? 2 : 1
  automatic_failover_enabled = local.carga
  port                       = 6379
  subnet_group_name          = aws_elasticache_subnet_group.principal.name
  security_group_ids         = [aws_security_group.datos.id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = false
  apply_immediately          = true
}

locals {
  redis_url = length(aws_elasticache_replication_group.principal) > 0 ? "redis://${aws_elasticache_replication_group.principal[0].primary_endpoint_address}:6379" : ""
}

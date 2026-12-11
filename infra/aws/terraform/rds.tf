# PostgreSQL 16 con pgvector (research.md R4): db.t4g.micro, una zona, 20 GB gp3, sin acceso público.
# Al apagar, el CLI detiene la instancia (AWS la reenciende sola a los 7 días; `estado` lo avisa).
# Nivel carga: una réplica de lectura (se borra al volver a normal; RDS no se puede detener con réplica).

resource "aws_db_subnet_group" "principal" {
  name       = "${local.prefijo}-db"
  subnet_ids = aws_subnet.publica[*].id
}

resource "aws_db_parameter_group" "pg16" {
  name   = "${local.prefijo}-pg16"
  family = "postgres16"

  # TLS obligatorio: PgBouncer y las migraciones se conectan cifrado.
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
}

resource "aws_db_instance" "principal" {
  identifier                 = "${local.prefijo}-pg"
  engine                     = "postgres"
  engine_version             = "16"
  instance_class             = "db.t4g.micro"
  allocated_storage          = 20
  storage_type               = "gp3"
  storage_encrypted          = true
  db_name                    = local.db_nombre
  username                   = local.db_usuario
  password                   = random_password.db.result
  db_subnet_group_name       = aws_db_subnet_group.principal.name
  parameter_group_name       = aws_db_parameter_group.pg16.name
  vpc_security_group_ids     = [aws_security_group.datos.id]
  publicly_accessible        = false
  multi_az                   = false
  backup_retention_period    = 1
  skip_final_snapshot        = true
  deletion_protection        = false
  apply_immediately          = true
  auto_minor_version_upgrade = true
}

resource "aws_db_instance" "replica" {
  count                      = local.carga ? 1 : 0
  identifier                 = "${local.prefijo}-pg-replica"
  replicate_source_db        = aws_db_instance.principal.identifier
  instance_class             = "db.t4g.micro"
  storage_type               = "gp3"
  storage_encrypted          = true
  parameter_group_name       = aws_db_parameter_group.pg16.name
  vpc_security_group_ids     = [aws_security_group.datos.id]
  publicly_accessible        = false
  multi_az                   = false
  skip_final_snapshot        = true
  deletion_protection        = false
  apply_immediately          = true
  auto_minor_version_upgrade = true
}

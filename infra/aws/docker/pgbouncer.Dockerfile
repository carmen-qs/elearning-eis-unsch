# syntax=docker/dockerfile:1
# PgBouncer del demo en ECS (spec 013): modo transacción, escucha 6432, TLS obligatorio hacia RDS.
# DB_HOST, DB_USER, DB_PASSWORD y DB_NAME los inyecta la definición de tarea (contraseña desde SSM).
FROM edoburu/pgbouncer:v1.26.1-p0
ENV LISTEN_PORT=6432 \
    POOL_MODE=transaction \
    AUTH_TYPE=scram-sha-256 \
    SERVER_TLS_SSLMODE=require \
    MAX_CLIENT_CONN=1000 \
    DEFAULT_POOL_SIZE=20 \
    IGNORE_STARTUP_PARAMETERS=extra_float_digits,options
EXPOSE 6432

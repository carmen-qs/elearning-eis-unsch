# syntax=docker/dockerfile:1
# Gateway nginx del demo en ECS (spec 013). Contexto de build: raíz del monorepo.
FROM nginx:1.27.5-alpine
COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY infra/aws/nginx/ecs.conf /etc/nginx/conf.d/default.conf
COPY infra/nginx/proxy_params.conf infra/nginx/proxy_params_api.conf /etc/nginx/
# El ALB termina TLS: a los servicios se les pasa el esquema que vio el visitante ($proto_cliente, en ecs.conf).
RUN sed -i 's/X-Forwarded-Proto \$scheme/X-Forwarded-Proto $proto_cliente/' \
      /etc/nginx/proxy_params.conf /etc/nginx/proxy_params_api.conf \
 && grep -q proto_cliente /etc/nginx/proxy_params.conf \
 && grep -q proto_cliente /etc/nginx/proxy_params_api.conf
EXPOSE 80

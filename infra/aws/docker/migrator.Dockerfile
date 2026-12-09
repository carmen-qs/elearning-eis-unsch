# syntax=docker/dockerfile:1
# Migraciones y semillas en la nube (spec 013, research.md R16). Tarea de una vez: `elearning.sh migrar`.
# Lleva las dependencias de desarrollo (Prisma CLI) y solo los `prisma/` y scripts de semillas, sin código de
# los servicios. Usa DIRECT_URL (RDS directo, TLS), nunca PgBouncer. Contexto de build: raíz del monorepo.
FROM node:22-slim
# OpenSSL: lo necesita el motor de esquemas de Prisma. pnpm queda descargado en la imagen (no en cada ejecución).
RUN apt-get update -y \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV COREPACK_HOME=/opt/corepack
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm --version \
 && pnpm install --frozen-lockfile \
      --filter @eis/auth --filter @eis/catalog --filter @eis/purchase --filter @eis/progress \
      --filter @eis/certificate --filter @eis/ai-assistant --filter @eis/notification-worker \
 && chmod -R a+rX /opt/corepack
USER node
CMD ["node", "infra/aws/docker/migrar.mjs"]

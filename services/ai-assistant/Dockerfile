# syntax=docker/dockerfile:1
# Contexto de build: raíz del monorepo (docker compose lo configura así).
FROM node:22-slim AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
# `build` ejecuta `prisma generate` (cliente en src/infrastructure/prisma/generated) y luego tsc.
RUN pnpm turbo run build --filter=@eis/ai-assistant...
RUN pnpm --filter=@eis/ai-assistant deploy --prod /out

FROM node:22-slim AS runtime
ENV NODE_ENV=production PORT=3006
WORKDIR /app
COPY --from=build /out .
# Carpeta de la caché del modelo de embeddings: propietaria `node` para que el volumen `models` herede permisos.
RUN mkdir -p /models && chown node:node /models
USER node
EXPOSE 3006
CMD ["node", "dist/main.js"]

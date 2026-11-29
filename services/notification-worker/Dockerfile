# syntax=docker/dockerfile:1
# Contexto de build: raíz del monorepo (docker compose lo configura así).
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
# `build` ejecuta `prisma generate` (cliente en src/infrastructure/prisma/generated) y luego tsc.
RUN pnpm turbo run build --filter=@eis/notification-worker...
RUN pnpm --filter=@eis/notification-worker deploy --prod /out

FROM node:22-alpine AS runtime
ENV NODE_ENV=production PORT=3007
WORKDIR /app
COPY --from=build /out .
USER node
EXPOSE 3007
CMD ["node", "dist/main.js"]

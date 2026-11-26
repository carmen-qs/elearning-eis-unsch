# syntax=docker/dockerfile:1
# Contexto de build: raíz del monorepo (docker compose lo configura así).
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
# `build` ejecuta `prisma generate` (cliente en src/infrastructure/prisma/generated) y luego tsc.
RUN pnpm turbo run build --filter=@eis/auth...
RUN pnpm --filter=@eis/auth deploy --prod /out

FROM node:22-alpine AS runtime
ENV NODE_ENV=production PORT=3001
WORKDIR /app
COPY --from=build /out .
# T085: la imagen debe conservar la base de datos de geoip-lite (viene dentro del paquete). Si un
# cambio de la instalación la descartara, el build falla aquí en vez de dejar US6 sin país en silencio.
RUN node -e "const g=require('geoip-lite');if(g.lookup('8.8.8.8')?.country!=='US'){console.error('geoip-lite sin datos');process.exit(1)}"
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]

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

# El modelo de embeddings (multilingual-e5-small, q8) va dentro de la imagen: ningún contenedor nuevo lo
# descarga al arrancar (spec 013, FR-014). Cambiar de modelo o cuantización exige re-ingestar.
FROM build AS model
RUN cp services/ai-assistant/scripts/download-model.mjs /out/download-model.mjs \
 && cd /out && node download-model.mjs /models Xenova/multilingual-e5-small \
 && rm /out/download-model.mjs

FROM node:22-slim AS runtime
ENV NODE_ENV=production PORT=3006 EMBEDDING_CACHE_DIR=/models
WORKDIR /app
COPY --from=build /out .
# Tarea de una vez `elearning.sh ingestar` (spec 013).
COPY services/ai-assistant/scripts/reingestar.mjs ./scripts/reingestar.mjs
# Modelo incluido; propietario `node` (también hereda permisos el volumen `models` en desarrollo).
COPY --from=model --chown=node:node /models /models
USER node
EXPOSE 3006
CMD ["node", "dist/main.js"]

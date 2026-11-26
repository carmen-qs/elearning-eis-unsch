# Plataforma E-learning EIS-UNSCH

Cursos de la Escuela de Ingeniería de Sistemas con pagos, progreso, certificados y asistente IA.
Ver [AGENTS.md](AGENTS.md) para stack y reglas.

## Requisitos

Node 22 (`nvm use`), pnpm 11 (`corepack enable`) y Docker con Compose.

## Puesta en marcha

```bash
cp .env.example .env        # ajusta valores locales
pnpm install
pnpm infra:up               # postgres, pgbouncer, redis y nginx (gateway en :8080)
pnpm dev                    # web (:3000) y servicios (:3001–:3007) en el host
```

Con `NGINX_TEMPLATE=dev` (por defecto) nginx enruta a los procesos del host vía
`host.docker.internal`. Prueba: `curl localhost:8080/api/auth/health`.

### Todo en contenedores

```bash
pnpm infra:apps:up          # equivale a NGINX_TEMPLATE=apps docker compose --profile apps up -d --build
```

## Estructura

`apps/web` · `services/*` · `packages/shared` · `infra` · `tests/{e2e,load}` ·
`docs/{adr,c4,capturas}`

## Scripts

`pnpm lint` · `pnpm typecheck` · `pnpm build` · `pnpm format`

## Puertos

web 3000 · auth 3001 · catalog 3002 · purchase 3003 · progress 3004 · certificate 3005 ·
ai-assistant 3006 · notification-worker 3007 · gateway 8080 · postgres 5432 · pgbouncer 6432 ·
redis 6379

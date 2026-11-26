# AGENTS.md — Plataforma E-learning EIS-UNSCH

## Contexto

Cursos de la Escuela de Ingeniería de Sistemas (UNSCH) con pagos, progreso, certificados y un
asistente IA en un chat lateral. Debe soportar **alta concurrencia**: todo servicio es sin estado
y escala horizontalmente.

## Stack

- Monorepo: pnpm workspaces + Turborepo (Node 22, ver `.nvmrc`).
- `apps/web`: Next.js (App Router) + TypeScript + Tailwind.
- `services/*`: auth, catalog, purchase, progress, certificate, ai-assistant, notification-worker
  (Node 22 + Express + TypeScript).
- `packages/shared`: logger (pino), `AppError`, middleware de errores, cliente Redis.
- `infra/`: Postgres 16 + pgvector, PgBouncer (modo transacción), Redis 7, nginx (gateway
  `/api/<servicio>`).

## Reglas

1. **Arquitectura hexagonal** en cada servicio: `src/{domain,application,infrastructure,http}`.
   `domain` no depende de nada externo; `http` e `infrastructure` son adaptadores.
2. **Sin estado**: nada de sesiones ni archivos en memoria/disco local. El estado va a Postgres
   (siempre vía PgBouncer) o Redis.
3. **Prueba primero**: escribe la prueba antes que la implementación.
4. **OpenAPI por servicio**: cada servicio mantiene su `openapi.yaml` actualizado.
5. **Sin secretos** en el repositorio: usa variables de entorno; `.env.example` solo con
   marcadores.
6. **Interfaz en español**: textos de UI y mensajes al usuario en español.
7. Usa `AppError` y el middleware compartido para errores; registra con el logger compartido.

## Comandos

- `pnpm install` — instalar dependencias
- `pnpm dev` — levantar apps y servicios en desarrollo
- `pnpm build` / `pnpm lint` / `pnpm typecheck` / `pnpm format`
- `pnpm infra:up` — infraestructura (postgres, pgbouncer, redis, nginx)
- `pnpm infra:apps:up` — además, apps y servicios en contenedores (perfil `apps`)
- `pnpm infra:down`

## Git
- Los mensajes de commit van **en inglés** con Conventional Commits:
  `tipo(scope): descripción`, donde el tipo es `feat`, `fix`, `docs`, `test`, `refactor`,
  `chore`, `ci` o `perf`, y el scope es el servicio (o `web`, `shared`, `infra`).
- Ejemplo: `feat(auth): add login endpoint`.

Nota: no modificar nada dentro de `.specify/`, `.claude/` ni `.agents/`.

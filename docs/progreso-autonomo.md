# Progreso autónomo

## Estado actual

- **Spec**: 002-catalogo-cursos — todas las tareas (Fases 1–7) marcadas `[x]`.
- **Último commit de código**: 5b07ca9 `test(catalog): add contract, Spanish messages and k6 read-load polish`.
- **Pruebas**: lint y typecheck en verde; catalog unit 304/304.
- **Siguiente paso**: PR #2 de 002 fusionada en main. Esperando roadmap para la spec 003.

## Pendientes (requieren decisión del usuario)

- **BLOQUEO specs 003–010**: `docs/propuesta-v2.md` y `docs/roadmap-specs.md` no están en ninguna
  rama (`main`, `002-catalogo-cursos`, remotas) ni en el historial. El commit 5b07ca9 ya está en
  `main` y no los contiene (solo infra, tests y docs de catalog). Probablemente quedaron sin
  commitear en otra copia local: hay que comitearlos o copiarlos a `docs/`.

## Infraestructura local

- `.env` local completado con claves JWT de desarrollo (`generate-dev-keys.mjs`); no se commitea.
- `.env.example` documenta ahora también `JWT_PREVIOUS_*` y `AUTH_JWKS_URL_INTERNAL`.
- `pnpm infra:up`: postgres, pgbouncer, redis y nginx arriba (postgres y redis healthy).

## Decisiones autónomas

- Ninguna todavía.

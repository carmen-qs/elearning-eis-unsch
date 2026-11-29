# Tasks: Web pública y cuenta

`W` = `apps/web`. Pruebas primero cuando aplica (utilidades con Vitest; flujos con Playwright).

- [ ] T001 Setup: dependencias (vitest, playwright, axe), `next.config` (rewrites y cabeceras), Tailwind base, `vitest.config.ts`, `playwright.config.ts`, CI
- [ ] T002 [P] Pruebas unitarias de `lib` (formato de precio/duración/fecha, consulta del catálogo, `next` seguro, normalización de código, errores de API)
- [ ] T003 `lib` (api, format, catalog-query, safe-next, certificate-code), `AuthProvider` y componentes base accesibles
- [ ] T004 [US1] Inicio, catálogo (filtros, paginación, estados), detalle (temario, reseñas), 404 y errores
- [ ] T005 [US2] Registro y verificación de correo (con reenvío)
- [ ] T006 [US3] Ingreso/salida, recuperación y restablecimiento
- [ ] T007 [US4] Verificación pública de certificados
- [ ] T008 Gateway simulado y pruebas E2E de US1–US4, accesibilidad (axe) y 360 px
- [ ] T009 README, lint, typecheck, build, revisión de seguridad/arquitectura

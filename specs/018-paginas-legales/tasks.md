# Tareas — Spec 018

- [ ] T001 purchase: pruebas unitarias del dominio `complaint` y del caso de uso (validación, correlativo, evento).
- [ ] T002 purchase: prueba de integración (20 reclamos a la vez ⇒ números 1–20 sin huecos; solo anexar; 401/403;
  límite por IP) y contrato.
- [ ] T003 purchase: migración, dominio, casos de uso, rutas, `openapi.yaml`.
- [ ] T004 notification-worker: prueba y plantilla de la copia del reclamo.
- [ ] T005 web: módulo `legal.ts`, páginas de términos, privacidad y Libro de Reclamaciones; registro de la Dirección;
  enlaces en el pie y en el checkout; fake gateway.
- [ ] T006 web: e2e `legales.spec.ts` (enlaces, envío con número y hoja, errores, registro de la Dirección) con axe.

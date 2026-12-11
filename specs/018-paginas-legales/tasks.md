# Tareas — Spec 018

- [x] T001 purchase: pruebas unitarias del dominio `complaint` y del caso de uso (validación, correlativo, evento).
- [x] T002 purchase: prueba de integración (20 reclamos a la vez ⇒ números 1–20 sin huecos; solo anexar; 401/403;
  límite por IP) y contrato.
- [x] T003 purchase: migración, dominio, casos de uso, rutas, `openapi.yaml`.
- [x] T004 notification-worker: prueba y plantilla de la copia del reclamo.
- [x] T005 web: módulo `legal.ts`, páginas de términos, privacidad y Libro de Reclamaciones; registro de la Dirección;
  enlaces en el pie y en el checkout; fake gateway.
- [x] T006 web: e2e `legales.spec.ts` (enlaces, envío con número y hoja, errores, registro de la Dirección) con axe.

## Notas

- Marcadores en `apps/web/src/lib/legal.ts`: `[RAZÓN SOCIAL]`, `[RUC]`, `[DIRECCIÓN]`, `[CORREO DE CONTACTO]` y
  `[CÓDIGO DEL BANCO DE DATOS]` (inscripción ante la Autoridad Nacional de Protección de Datos Personales).
- La respuesta al consumidor se envía por correo fuera de la plataforma (fuera de alcance).
- Antes de producción hay que aplicar la migración `20261220000000_complaints` de purchase y reconstruir purchase,
  notification-worker y web.

# Progreso autónomo

## Estado actual

- **Spec en curso**: 003-compra-inscripcion (rama `003-compra-inscripcion`). Todas las tareas
  (T001–T040) hechas; falta la PR y su CI.
- **Último commit de código**: ver `git log` de la rama (fases: base y compra idempotente, inscripción
  gratuita/cupones/historial, proyección en catalog, contrato y pulido).
- **Pruebas**: purchase unit 56/56 (cobertura 83 % líneas), integración 46/46 (también con
  `TEST_PGBOUNCER=1`); catalog integración 191/191.
- **Siguiente paso**: abrir la PR de 003, esperar CI, fusionar y seguir con la spec 004 (progreso).

## Completado

- 001 Autenticación (PR #1), 002 Catálogo (PR #2), documentos de la hoja de ruta (PR #4).

## Pendientes (requieren decisión o credencial del usuario)

- **Culqi real**: `CulqiGateway` está implementado y probado contra un servidor HTTP simulado, pero
  hay que verificar con llaves de integración reales (a) el filtro por referencia de `lookup`
  (`GET /charges?reference=`) y (b) cómo autentica Culqi sus avisos (hoy HMAC-SHA256 en
  `X-Signature` con `PAYMENT_WEBHOOK_SECRET`). Mientras tanto el reconciliador cubre cualquier
  falla del webhook.

## Infraestructura local

- `.env` local con claves JWT de desarrollo y contraseña de Postgres alineada con el volumen
  existente (`eis_dev_password`). `pnpm infra:up`: postgres, pgbouncer, redis y nginx arriba.
- Migración de `purchase` aplicada en la base local y servicio probado por PgBouncer (`/health` 200).

## Decisiones autónomas (spec 003)

DA-001 a DA-011 en `specs/003-compra-inscripcion/spec.md` y DA-P1 a DA-P10 en `plan.md`/`research.md`.
Las más relevantes: sin reembolsos; un cupón por compra; acceso de pago permanente; las inscripciones
gratuitas no se reabren; compra por `courseSlug`; el catálogo se alimenta por el stream
`purchase:events`; la pasarela falsa solo para desarrollo y pruebas.

## Revisión independiente de seguridad y arquitectura (spec 003)

Hallazgos y resolución:

- MEDIUM — la cotización permitía adivinar códigos de cupón sin límite → límite de tasa por usuario
  (`purchase:rl:{uid}:quote`) con prueba unitaria e integración. Corregido.
- HIGH (hallado durante las pruebas) — carrera de doble cobro con claves distintas entre la comprobación
  de inscripción y la inserción del pago → candado de asesoría por (usuario, curso) tomado también al
  confirmar el pago. Corregido, con prueba de 10 compras paralelas.
- Sin hallazgos CRITICAL. Verificado: precio solo del catálogo, token de pago nunca persistido ni
  registrado, SQL siempre parametrizado, webhook autenticado y re-consultado, dominio sin dependencias.

---
description: "Tareas de la feature Pago real con Culqi"
---

# Tasks: Pago real con Culqi

**Input**: `specs/011-pago-real-culqi/` (plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md)

**Tests**: obligatorias (constitución IV, prueba primero): cada tarea de código parte de una prueba que falla. Ninguna prueba automática llama a Culqi (respuestas simuladas con `fetchImpl`); CI y e2e usan `PAYMENT_GATEWAY=fake`.

**Formato**: `- [ ] T### [P?] [US?] Descripción con ruta`. `[P]` = paralelizable (archivos distintos, sin dependencias abiertas).

Rutas relativas a la raíz. `purchase` = `services/purchase`.

## Phase 1: Setup

- [x] T001 Verificar sin imprimir valores que `.env` tiene `PAYMENT_GATEWAY=culqi`, `CULQI_PUBLIC_KEY=pk_test_…` y `CULQI_SECRET_KEY=sk_test_…`; si alguna es `live`, detenerse y avisar (comprobación manual, nada que versionar).
- [x] T002 [P] Añadir `CULQI_PUBLIC_KEY=` con marcador y documentar `PAYMENT_GATEWAY=culqi|fake` en `.env.example`; pasar `CULQI_PUBLIC_KEY`, `CULQI_SECRET_KEY` y `NODE_ENV` al servicio `purchase` en `infra/docker-compose.yml` (sin valores).
- [x] T003 [P] Instalar `cloudflared` en WSL (con permiso del usuario) y comprobar `cloudflared --version`.

## Phase 2: Foundational (bloquea todas las historias)

- [x] T004 (parcial: `GET /purchases/config` y descripción del webhook; el resto del contrato —`202` con `action`, `PAYMENT_TOKEN_REUSED`, `/3ds`— se añade con US3 y US5) Actualizar primero el contrato `purchase/openapi.yaml` según `contracts/purchase-changes.md`: `GET /purchases/config`, `202` con `action`, `409 PAYMENT_TOKEN_REUSED`, `POST /purchases/{id}/3ds`, webhook sin firma; ajustar `purchase/tests/integration/openapi-contract.test.ts` y que falle.
- [x] T005 Prueba de configuración en `purchase/tests/unit/config.test.ts`: con `culqi` exige `CULQI_SECRET_KEY` y `CULQI_PUBLIC_KEY` (`sk_`/`pk_` del mismo entorno), `PAYMENT_WEBHOOK_SECRET` ya no es obligatorio, `sk_live_` fuera de `NODE_ENV=production` falla, los mensajes de error nunca incluyen valores.
- [x] T006 Implementar T005 en `purchase/src/infrastructure/config.ts` (campo `culqi.publicKey`, validaciones, `Config`).
- [x] T007 Migración Prisma en `purchase/prisma/schema.prisma` y `purchase/prisma/migrations/<fecha>_culqi_real/`: `Payment.tokenHash` y `Payment.threeDsRequired` (índice único parcial en el primero) según `data-model.md`; tabla `ProcessedGatewayEvent` con `ProcessedGatewayEvent.eventId`, `.paymentId`, `.outcome` y `.receivedAt` según `data-model.md`. Regenerar el cliente.
- [x] T008 Extender el puerto en `purchase/src/application/ports/index.ts`: `ChargeResult.status` + `requires_action` con `action`, `PaymentGateway.resolveWebhook` (reemplaza `verifyWebhook`) y `publicConfig()`; adaptar `purchase/src/infrastructure/gateway/fake-gateway.ts` y `purchase/tests/support/fakes.ts` (el fake conserva su HMAC propio solo para pruebas) y la prueba `purchase/tests/unit/infrastructure/gateway.test.ts`.

**Checkpoint**: contrato, configuración, esquema y puerto listos; `pnpm --filter @eis/purchase typecheck test` en verde con el fake.

## Phase 3: US1 — Pago con tarjeta y matrícula (P1) 🎯 MVP

**Independent Test**: con `culqi` y la tarjeta de venta exitosa, comprar un curso → cargo en CulqiPanel y matrícula.

- [x] T009 [P] [US1] Pruebas unitarias en `purchase/tests/unit/infrastructure/culqi-gateway.test.ts` (respuestas simuladas por `fetchImpl`): `POST /charges` con `Authorization: Bearer`, `amount` en céntimos, `currency_code: PEN`, `email`, `source_id`, `metadata.payment_id`; 201 ⇒ `approved` con `chr_`; el cuerpo enviado nunca incluye la llave; timeout/red/5xx/429 ⇒ `GatewayUnavailableError` **sin reintento** (una sola llamada); monto fuera de 100…9 999 900 céntimos ⇒ error de validación **sin llamar a Culqi** (U1).
- [x] T010 [P] [US1] Prueba de `GET /purchases/config` en `purchase/tests/integration/purchase.test.ts`: devuelve `{ gateway, publicKey }` (`null` con fake) y exige sesión de estudiante.
- [x] T011 [US1] Reescribir `purchase/src/infrastructure/gateway/culqi-gateway.ts` para pasar T009 (sin SDK, `AbortSignal.timeout`, sin cabecera de idempotencia, sin logs de token ni llaves); eliminar la dependencia de `purchase/src/infrastructure/gateway/webhook-signature.ts` en el adaptador de Culqi.
- [x] T012 [US1] Cablear la selección `PAYMENT_GATEWAY` en `purchase/src/container.ts` (Culqi con sus llaves, fake para pruebas) y añadir `GET /purchases/config` en `purchase/src/http/routes/purchase.routes.ts`.
- [x] T013 [P] [US1] Prueba de la web en `apps/web/tests/` para `culqi-checkout`: carga del script una sola vez, creación de `CulqiCheckout` con `paymentMethods` `{tarjeta, yape}` solamente, envío de solo `token.id` a `POST /purchases` con `Idempotency-Key`, cierre del modal; que falle primero.
- [x] T014 [US1] Implementar `apps/web/src/lib/culqi-checkout.ts` y modo `culqi` en `apps/web/src/components/Checkout.tsx` (con `fake` se mantiene la UI actual de tarjetas de prueba); estados `paying` y `paid` con foco y `aria-live` (WCAG 2.1 AA), textos en español.
- [x] T015 [US1] Prueba de integración "pago aprobado ⇒ matrícula única y evento en outbox" en `purchase/tests/integration/purchase.test.ts` usando Culqi simulado y cupón del 100 %/con descuento (regla de precios de la spec 003 intacta).

**Checkpoint US1**: compra aprobada de punta a punta con respuestas simuladas.

## Phase 4: US2 — Rechazos con mensaje claro (P1)

**Independent Test**: tarjetas de error de la documentación ⇒ mensaje en español, sin matrícula, reintento posible.

- [x] T016 [P] [US2] Pruebas unitarias en `purchase/tests/unit/infrastructure/culqi-messages.test.ts`: `outcome.code`/`decline_code` (fondos insuficientes, robada, perdida, CVV incorrecto, fraude, error de procesamiento) ⇒ mensajes en español; código desconocido ⇒ mensaje genérico sin detalles internos.
- [x] T017 [US2] Implementar `purchase/src/infrastructure/gateway/culqi-messages.ts` y el mapeo de errores 4xx de Culqi a `rejected` con `reason` en `purchase/src/infrastructure/gateway/culqi-gateway.ts`.
- [x] T018 [US2] Prueba de integración: rechazo ⇒ `402 PAYMENT_REJECTED`, pago `REJECTED`, cupón liberado, sin matrícula y nueva compra posible (`purchase/tests/integration/purchase.test.ts`); luego ajustar lo que falle.
- [x] T019 [US2] Estados `rejected`/`error` con botón "Intentar de nuevo" y "Estamos confirmando tu pago, no lo repitas" (resultado desconocido) en `apps/web/src/components/Checkout.tsx` y `apps/web/src/lib/checkout-state.ts`, con su prueba en `apps/web/tests/`.

## Phase 5: US3 — Doble clic = un solo cargo (P1)

**Independent Test**: dos solicitudes simultáneas con la misma `Idempotency-Key` ⇒ 1 cargo, 1 matrícula; token reutilizado ⇒ sin cobro.

- [x] T020 [P] [US3] Pruebas en `purchase/tests/integration/purchase.test.ts`: 20 solicitudes concurrentes misma clave ⇒ una llamada a Culqi simulado; mismo token con otra clave ⇒ `409 PAYMENT_TOKEN_REUSED` sin llamar a Culqi; resultado desconocido ⇒ pago `PENDING`, **cero reintentos** de `POST /charges` y el reconciliador consulta (nunca vuelve a cobrar).
- [x] T021 [US3] Guardar `Payment.tokenHash` = `sha256(paymentToken)` (campo definido en `data-model.md` `Payment.tokenHash`) al crear el pago y rechazar duplicados con `PAYMENT_TOKEN_REUSED` en `purchase/src/application/use-cases/purchase-course.ts`, `purchase/src/infrastructure/prisma/unit-of-work.ts` y `purchase/src/domain/errors.ts`.
- [x] T022 [US3] Implementar `lookup` de Culqi (listado acotado por correo, monto y ventana de fechas; compara `metadata.payment_id`; consulta directa por `chr_` si ya se conoce) en `purchase/src/infrastructure/gateway/culqi-gateway.ts`, con prueba unitaria en `purchase/tests/unit/infrastructure/culqi-gateway.test.ts`.
- [x] T022b [P] [US3] Prueba del reconciliador con reloj simulado: un pago pendiente cuyo cargo Culqi ya resolvió se cierra en menos de 2 minutos con `RECONCILE_INTERVAL_MS` por defecto (SC-006, U2) en `purchase/tests/unit/application/` y `purchase/tests/integration/purchase.test.ts`.
- [x] T023 [US3] La web ignora un segundo clic y conserva la `Idempotency-Key` hasta un resultado final (ya cubierto por `checkout-state.ts`); añadir prueba de doble clic con el modal de Culqi en `apps/web/tests/`.

## Phase 6: US6 — Webhook sin confiar en él (P2)

**Independent Test**: aviso falso ⇒ sin efectos; aviso real repetido ⇒ un solo efecto.

- [x] T024 [P] [US6] Pruebas unitarias del webhook en `purchase/tests/unit/infrastructure/culqi-gateway.test.ts`: `data` string JSON, id del cargo como puntero, re-consulta `GET /charges/{id}`, se toma `metadata.payment_id` **de la respuesta de Culqi** y no del aviso; cuerpo inválido, tipo no soportado y cargo inexistente ⇒ `null`.
- [x] T025 [P] [US6] Pruebas de integración en `purchase/tests/integration/purchase.test.ts` (o `webhook.test.ts`): aviso que dice "pagado" pero Culqi dice rechazado ⇒ sin cambios; mismo `event.id` dos veces ⇒ un solo efecto; Culqi caído ⇒ el pago no se marca fallido; cuerpo mal formado ⇒ sin error 500.
- [x] T026 [US6] Implementar `resolveWebhook` en `purchase/src/infrastructure/gateway/culqi-gateway.ts`, la tabla `ProcessedGatewayEvent` (`data-model.md` `ProcessedGatewayEvent.eventId`) en `purchase/src/infrastructure/prisma/unit-of-work.ts` y la deduplicación por `event.id` en la misma transacción en `purchase/src/application/use-cases/resolve-payment.ts`.
- [x] T027 [US6] `POST /webhooks/payment` responde 200 de inmediato y procesa después, sin depender de HMAC en `purchase/src/http/app.ts` (el fake conserva su verificación propia).

## Phase 7: US4 — Yape (P2)

**Independent Test**: celular de prueba `900 000 001` + código de 6 dígitos ⇒ aprobado.

- [x] T028 [P] [US4] Prueba unitaria: `source_id` `ype_…` se acepta igual que `tkn_…` y un código vencido/inválido produce rechazo con mensaje en español (`purchase/tests/unit/infrastructure/culqi-gateway.test.ts`, `culqi-messages.test.ts`).
- [x] T029 [US4] Validar el formato del token (`tkn_`/`ype_` en modo culqi, `tok_` en fake) en `purchase/src/http/schemas/index.ts` y habilitar `yape: true` en `apps/web/src/lib/culqi-checkout.ts`.

## Phase 8: US5 — 3DS (P2)

**Independent Test**: tarjeta de 3DS (`review@culqi.com`) ⇒ "Verificando con tu banco" ⇒ resultado.

- [x] T030 [US5] **Antes de codificar**: leer docs.culqi.com/es/documentacion/culqi-3ds; si no se puede leer, usar las demos oficiales de la org `culqi` en GitHub (`*-demo-checkoutv4-culqi3ds`) para ver cómo se carga Culqi3DS, sus parámetros y cómo se reenvía el cargo con `authentication_3DS`; completar `research.md` R5 y citar repo y archivo en ADR-020. Si sigue sin quedar claro, detenerse y pedir lo que falte.
- [x] T031 [P] [US5] Pruebas: 200 con `action_code: REVIEW` ⇒ `requires_action` ⇒ `202` con `action`, pago `PENDING` con `Payment.threeDsRequired` (`data-model.md` `Payment.threeDsRequired`); `POST /purchases/{id}/3ds` resuelve aprobado/rechazado; ajeno o ya resuelto ⇒ 403/409; autenticación abandonada ⇒ expira (`purchase/tests/unit/…`, `purchase/tests/integration/purchase.test.ts`).
- [x] T032 [US5] Implementar el caso de uso `purchase/src/application/use-cases/confirm-3ds.ts`, la ruta `POST /purchases/{id}/3ds` en `purchase/src/http/routes/purchase.routes.ts` y el mapeo `REVIEW` en `purchase/src/infrastructure/gateway/culqi-gateway.ts`.
- [x] T033 [US5] Estado `verifying3ds` y puente con Culqi3DS en `apps/web/src/lib/checkout-state.ts`, `apps/web/src/lib/culqi-checkout.ts` y `apps/web/src/components/Checkout.tsx`, con su prueba en `apps/web/tests/`.

## Phase 9: US7 — Operación y paso a producción (P3)

**Independent Test**: arrancar con cada valor; con `culqi` sin llaves falla sin imprimir valores.

- [ ] T034 [P] [US7] Prueba e2e/humo en modo fake: ninguna llamada a `api.culqi.com` durante `pnpm --filter @eis/purchase test` y `pnpm --filter web test:e2e` (`purchase/tests/integration/helpers/harness.ts`, `apps/web/e2e/`).
- [x] T035 [P] [US7] ADR en `docs/adr/ADR-020-pago-real-culqi-sin-idempotencia-ni-firma.md`: sin idempotencia nativa y webhook sin firma ⇒ idempotencia propia y re-consulta; citar repo y archivo de las demos usadas para 3DS; añadir a ADR-017 una nota "ampliado por ADR-020".
- [x] T036 [P] [US7] `purchase/README.md`: variables, uso con `cloudflared`, URL del webhook y paso a producción (solo cambiar llaves `pk_live_`/`sk_live_`, `NODE_ENV=production` y registrar el webhook con el dominio real); actualizar `infra/README.md` si aplica.

## Phase 10: Prueba real en sandbox y evidencias

- [ ] T037 Reconstruir y levantar `purchase` y `web` con `PAYMENT_GATEWAY=culqi` (`.local-evidencias/dc.sh up -d --build purchase web`), comprobar `/health` y `GET /purchases/config`.
- [ ] T038 Abrir el túnel (`cloudflared tunnel --url http://localhost:8080`) y dar al usuario la URL exacta para registrar en CulqiPanel → Desarrollo → Webhooks (`…/api/purchase/webhooks/payment`); esperar a que el usuario la registre.
- [ ] T039 Ejecutar `quickstart.md` pasos 2–7 (aprobado, rechazado, Yape, 3DS, doble clic, webhook) con el navegador; guardar capturas (checkout, 3DS si aparece, éxito, curso matriculado) en `.local-evidencias/` (nunca en git).
- [ ] T040 Validar en sandbox el listado de cargos de `lookup` (T022) y corregir `research.md` R4 con el resultado real.

## Phase 11: Polish

- [x] T041 [P] `pnpm lint`, `pnpm typecheck`, `pnpm build` y cobertura ≥ 70 % en `application`/`domain` de `purchase`.
- [ ] T042 Revisión de seguridad: ni llaves ni tokens en logs, respuestas ni commits (`git grep -nE "sk_(test|live)_|pk_(test|live)_"` debe salir vacío).
- [ ] T043 Commits en inglés con Conventional Commits (`feat(purchase): …`, `feat(web): …`, `docs: …`); sin push ni PR hasta que el usuario lo autorice.

## Dependencies & Execution Order

- Setup → Foundational (T004–T008) → historias. US1 es el MVP y la base de las demás.
- US2, US3 y US6 dependen de US1 (adaptador y caso de uso); entre sí son independientes (US6 puede ir en paralelo con US2/US3 salvo `culqi-gateway.ts` compartido: serializar los cambios a ese archivo).
- US4 depende de US1; US5 de US1 y de T030; US7 es transversal y puede ir en paralelo desde Foundational.
- Phase 10 requiere US1–US3 y US6 (US4/US5 para sus pasos); T038 depende del usuario.

## Parallel Examples

- Tras Foundational: T009, T010 y T013 en paralelo (archivos de prueba distintos).
- Documentación T035 y T036 en paralelo con cualquier historia.

## Implementation Strategy

1. MVP = Setup + Foundational + US1 (pago aprobado), validado con respuestas simuladas y luego en sandbox.
2. Añadir US2 y US3 (P1 restantes) → núcleo seguro de cobro.
3. US6 (webhook), US4 (Yape), US5 (3DS) en ese orden.
4. Phase 10 solo cuando el usuario haya registrado el webhook; commits locales sin push.

# Data Model: Pago real con Culqi

## Cambios en el esquema `purchase`

### `Payment` (tabla `payments`, existente)

| Campo                                           | Cambio                             | Notas                                                                                                                     |
| ----------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `Payment.tokenHash` (`token_hash`)              | **nuevo**, `VARCHAR(64)`, nullable | `sha256(paymentToken)`. Índice único parcial (`WHERE token_hash IS NOT NULL`). Un token se usa una vez; no es reversible. |
| `gateway_charge_id`                             | sin cambio                         | `chr_…` cuando se conoce.                                                                                                 |
| `reject_reason`                                 | sin cambio                         | mensaje en español para el estudiante.                                                                                    |
| `Payment.threeDsRequired` (`three_ds_required`) | **nuevo**, `BOOLEAN` default false | indica que el pago espera autenticación del banco.                                                                        |

Estados: `PENDING → PAID | REJECTED | EXPIRED` (sin cambios; 3DS es un subestado de `PENDING`).

### `ProcessedGatewayEvent` (tabla `processed_gateway_events`, nueva)

| Campo                                              | Tipo              | Notas                             |
| -------------------------------------------------- | ----------------- | --------------------------------- |
| `ProcessedGatewayEvent.eventId` (`event_id`)       | `VARCHAR(100)` PK | `evt_…` de Culqi.                 |
| `ProcessedGatewayEvent.paymentId` (`payment_id`)   | `UUID` null       | pago afectado (si se identificó). |
| `ProcessedGatewayEvent.outcome` (`outcome`)        | `VARCHAR(20)`     | `processed` \| `ignored`.         |
| `ProcessedGatewayEvent.receivedAt` (`received_at`) | `TIMESTAMPTZ`     |                                   |

El `INSERT … ON CONFLICT DO NOTHING` ocurre en la misma transacción que la resolución del pago: un aviso repetido no produce efectos.

## Tipos del puerto (`application/ports`)

- `ChargeResult.status`: `approved | rejected | pending | requires_action` (nuevo: `requires_action`, con `action: { type: 'three_ds' }`).
- `PaymentGateway.resolveWebhook(rawBody, headers) → { eventId, reference, result } | null` (sustituye a `verifyWebhook`; Culqi re-consulta, el fake verifica su HMAC de pruebas).
- `PaymentGateway.publicConfig() → { gateway, publicKey | null }`.

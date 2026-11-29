# Data Model: esquema `purchase`

Referencias a otros esquemas (`user_id`, `course_id`) son UUID sin llave foránea.

## coupons

id uuid PK · code text (MAYÚSCULAS, único) · discount_pct smallint CHECK 1..100 · valid_from timestamptz ·
valid_until timestamptz CHECK > valid_from · max_uses int CHECK > 0 · used_count int CHECK 0..max_uses ·
active bool · created_by uuid · created_at · deactivated_at, deactivated_by.

## payments

id uuid PK · user_id · course_id · course_slug · currency 'PEN' · original_amount_cents int ≥ 0 ·
amount_cents int ≥ 0 · coupon_id (FK a coupons) null · gateway text ('culqi'|'fake'|'none') ·
gateway_charge_id text null · status ('PENDING'|'PAID'|'REJECTED'|'EXPIRED') · reject_reason text null ·
idempotency_key text · request_fingerprint text · coupon_released bool · created_at · updated_at.
Índices: único (user_id, idempotency_key); único parcial (user_id, course_id) WHERE status='PENDING';
(user_id, created_at DESC, id DESC); parcial (created_at) WHERE status='PENDING' (reconciliador).

Transiciones: PENDING → PAID | REJECTED | EXPIRED; ninguna otra.

## enrollments

id uuid PK · user_id · course_id · course_slug · type ('PAID'|'FREE') · payment_id null ·
expires_at timestamptz null (CHECK: FREE ⇒ no nulo; PAID ⇒ nulo) · expired_notified_at null · created_at.
Único (user_id, course_id). Índice parcial (expires_at) WHERE type='FREE' AND expired_notified_at IS NULL.

## outbox

id bigserial PK · kind 'event' · payload jsonb · created_at · available_at · attempts · processed_at ·
locked_until · last_error. Índice parcial por pendientes (igual que catalog).

## audit_logs

id · actor_id · action ('coupon.created'|'coupon.deactivated') · entity · entity_id · data jsonb · created_at.

# Research: Compra e Inscripción

## R-01 Idempotencia en tres capas

- **Decisión**: `SET purchase:idem:{uid}:{key} {state:"processing",fp} NX EX 86400`. Si existe:
  `completed` con la misma huella (SHA-256 de courseSlug+token+couponCode normalizado) → se devuelve la
  respuesta guardada (200/201/202/402 originales con cabecera `Idempotent-Replayed: true`); huella distinta → 409
  `IDEMPOTENCY_KEY_REUSED`; `processing` → 409 `REQUEST_IN_PROGRESS` con `Retry-After: 2`.
  Al terminar se sobrescribe con el resultado (misma TTL). Si el proceso muere con `processing`, la clave
  caduca en 60 s (`processing` usa TTL corto y se renueva al terminar), y el índice único de la base y el
  pago pendiente único evitan el segundo cobro.
- **Por qué**: Redis rechaza el 99 % de duplicados con coste mínimo; la base es la barrera final.
- **Alternativas**: solo base de datos (cada repetición toca el primario); bloqueo distribuido (Redlock; más complejo).
- **Redis caído**: 503 (falla cerrada).

## R-02 Orden de operaciones y no cobrar dos veces

1. Validar y cargar curso (catálogo). 2. Reservar idempotencia. 3. Transacción corta: comprobar
   no inscrito, reservar cupón con `UPDATE ... WHERE used_count < max_uses AND active AND vigente`
   (atómico), insertar `payments(status=PENDING)` (únicos protegen). 4. Fuera de transacción:
   `gateway.charge(...)` con timeout 8 s y `reference = payment.id`. 5. Transacción: pago → PAID +
   inscripción + outbox (o REJECTED + liberar cupón). 6. Guardar respuesta en idempotencia.

- Un fallo tras el paso 4 deja `PENDING`; el reconciliador (cada 30 s, pagos pendientes de > 60 s,
  `SKIP LOCKED`) consulta `gateway.lookup(reference)` y resuelve; tras 24 h sin cargo → `REJECTED/EXPIRED`.
- **Alternativas**: sagas con compensación (excesivo).

## R-03 Cupones

Atómico con `UPDATE ... RETURNING` (sin lectura previa). Liberación idempotente con
`coupon_released` en el pago. Código normalizado a mayúsculas sin espacios. Cupón 100 %: precio final 0 →
pago `gateway='none'`, PAID, sin llamar a la pasarela.

## R-04 Inscripción gratuita y vencimiento

`expires_at = ventana.end`; solo si `now ∈ [start, end)`. Acceso vigente = `type=PAID` o `expires_at > now`.
Trabajo periódico (cada 60 s, `SKIP LOCKED`) emite `enrollment.expired` una vez (`expired_notified_at`).
La verificación de acceso compara con la hora actual, así el cierre es inmediato aun sin el trabajo (SC-006).

## R-05 Datos del curso

`CourseDirectory` (HTTP al catálogo, `GET /courses/{slug}`) con caché Redis de 30 s y single-flight
mínimo; 404 → "curso no disponible"; error → 503 sin cobrar. Convierte el JSON público a
`{id, slug, title, modality, priceCents, accessWindow}`. Solo cursos publicados llegan por la API pública.

## R-06 Webhook

`POST /webhooks/payment`: cuerpo crudo; el adaptador valida autenticidad (HMAC-SHA256 del cuerpo con
`PAYMENT_WEBHOOK_SECRET`, comparación en tiempo constante) y extrae la referencia; el caso de uso vuelve a
consultar el cargo y resuelve el pago de forma idempotente (transición solo desde PENDING).
Responde 200 salvo firma inválida (401). Culqi no firma sus webhooks de forma estándar: queda
pendiente confirmar el mecanismo con llaves reales (se registra en `docs/progreso-autonomo.md`); por eso el
reconciliador es el respaldo y el webhook nunca confía en el estado del cuerpo.

## R-07 Eventos y catálogo

Outbox `purchase.outbox` → relé → `XADD purchase:events MAXLEN ~ 10000`. El catálogo lee con grupo
`catalog` (`XREADGROUP`, `XACK`, reclamo de pendientes con `XAUTOCLAIM`), idempotente por upsert en
`catalog.enrollments(user_id, course_id)`. Orden: `enrollment.expired` solo marca `expires_at` (no borra).
`ENROLLMENT_CHECKER=projected` es el valor del compose y de `.env.example`; el predeterminado del código sigue siendo `redis` para no romper el desarrollo local (DA-P10).

## R-08 Límite de tasa

Ventana fija en Redis `purchase:rl:{uid}`: 10 intentos de compra por 10 min → 429 `RATE_LIMITED`.

## R-09 Seguridad

Token de pago y email no se loguean; el logger redacta `paymentToken`. `Authorization` obligatorio salvo
`/health` y webhook. Solo `student` compra/inscribe; solo `director` gestiona cupones. Cuerpos limitados a 16 KB.

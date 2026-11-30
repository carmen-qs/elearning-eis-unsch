# ADR-017: Idempotencia en tres capas y reconciliación de pagos

- **Estado**: aprobada (decisión autónoma)
- **Fecha**: 2026-11-28

## Contexto

Un cobro duplicado es el peor fallo del módulo de compra. Los duplicados vienen de reintentos del
cliente, peticiones concurrentes, y de tiempos de espera de la pasarela donde el cargo pudo hacerse.

## Decisión

1. Reserva de la clave en Redis (`SET NX`, 24 h) con huella de la solicitud.
2. Índices únicos en PostgreSQL: `(user_id, idempotency_key)` y un solo pago `PENDING` por (usuario, curso).
3. El `payment.id` viaja como referencia del cargo; si no se conoce el resultado, el pago queda `PENDING` y un
   reconciliador (con `SKIP LOCKED`) consulta la pasarela por esa referencia. El webhook solo dispara la
   misma consulta, nunca decide el estado.
   Los eventos salen por outbox transaccional (ADR-016). Redis caído ⇒ 503 (falla cerrada).

## Consecuencias

Un cargo desconocido nunca se repite ni se pierde; la latencia añade ≤ 90 s en el peor caso de
timeout. Alternativas descartadas: solo base de datos, Redlock, sagas con compensación.

> **Ampliado por [ADR-020](ADR-020-pago-real-culqi-sin-idempotencia-ni-firma.md)** (pago real con Culqi): Culqi no ofrece
> idempotencia ni firma sus avisos, así que se añade el token de un solo uso, el registro de avisos por
> `event.id` y la re-consulta obligatoria del webhook.

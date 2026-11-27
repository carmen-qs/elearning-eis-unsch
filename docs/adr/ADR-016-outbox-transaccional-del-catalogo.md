# ADR-016: Outbox transaccional para invalidación, purga y eventos del catálogo

- **Estado**: aprobada
- **Fecha**: 2026-11-27

## Contexto

Una autorización o una ocultación de reseña debe, además de confirmarse en PostgreSQL, invalidar la
caché Redis, purgar el borde (CDN) y publicar un evento en Redis Streams (`course.published`,
`course.reviewed`). Hacerlo después del commit son tres escrituras fuera de la transacción: si el
proceso muere entre ellas, un curso publicado no se ve (SC-004) o un evento se pierde.

## Decisión

La transacción de negocio inserta filas en `catalog.outbox` (`kind = cache | event`). Un relé en cada
instancia las procesa cada 2 s y justo tras el commit, con `SELECT ... FOR UPDATE SKIP LOCKED` dentro
de una transacción (compatible con PgBouncer en modo transacción). Cada acción es idempotente
(`INCR` de versión, purga, `XADD`); las fallas reintentan con retroceso exponencial y las filas
procesadas se purgan a los 7 días. Entrega _al-menos-una-vez_; los consumidores son idempotentes.

## Consecuencias

- Una tabla, un relé de ~100 líneas y una métrica de retraso (log de alerta si la fila más antigua
  sin procesar supera 60 s).
- Latencia de efectos de milisegundos en el caso normal.
- Varias instancias procesan en paralelo sin duplicar gracias a `SKIP LOCKED`.

## Alternativas descartadas

Publicar tras el commit sin reintentos (pierde efectos), `LISTEN/NOTIFY` (incompatible con PgBouncer
en modo transacción), captura de cambios con Debezium (desproporcionada para el proyecto).

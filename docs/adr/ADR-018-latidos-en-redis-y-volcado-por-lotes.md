# ADR-018: Latidos de progreso en Redis y volcado por lotes

- **Estado**: aprobada (decisión autónoma)
- **Fecha**: 2026-11-28

## Contexto

Miles de estudiantes envían su posición cada 15 s (≈ 200 escrituras/s). Escribir cada una en PostgreSQL
saturaría el primario sin aportar valor: solo importa la última posición por clase.

## Decisión

El latido escribe en un hash de Redis y marca la clase como sucia. Un trabajo cada 30 s vuelca los
sucios con un UPSERT por lote y confirma cada entrada con un script Lua que la quita solo si su versión no
cambió. La finalización del curso se registra con una fila única y un evento por outbox en la misma transacción.

## Consecuencias

Una caída de Redis o del proceso pierde, como máximo, ~30 s de posición. A cambio, el primario recibe
~4 escrituras por segundo por cada 120 estudiantes activos (no 8). Alternativas descartadas: escritura directa a
PostgreSQL, colas externas (Kafka/SQS), contadores con `INCR`.

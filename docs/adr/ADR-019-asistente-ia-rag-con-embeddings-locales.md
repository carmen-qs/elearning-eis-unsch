# ADR-019: Asistente IA con RAG, embeddings locales y LLM compatible con OpenAI

- **Estado**: aprobada (decisión autónoma)
- **Fecha**: 2026-11-28

## Contexto

El asistente debe responder solo con lo dicho en la clase, citar el minuto y degradar sin afectar al resto.
El presupuesto es bajo (principio X) y el proveedor del LLM puede cambiar.

## Decisión

RAG sobre PostgreSQL + pgvector (HNSW coseno), embeddings `multilingual-e5-small` (384 dim) ejecutados en el propio
servicio con Transformers.js, y el LLM detrás de un puerto con un adaptador para la API de chat compatible con
OpenAI (cubre proveedores gratuitos o locales). Antes del LLM: acceso, límite de 20/h, caché de 24 h y un umbral de
similitud que evita llamar al modelo cuando no hay contenido. Alrededor del LLM: tiempo máximo de 20 s e interruptor
de circuito. La respuesta viaja por SSE.

## Consecuencias

Sin costo por embeddings ni servicio adicional; el primer arranque descarga el modelo (~120 MB, cacheable) y
consume CPU/RAM por instancia. Un proveedor distinto de LLM solo requiere otro adaptador. Alternativas descartadas:
base vectorial dedicada, embeddings por API de pago, LLM sin umbral de relevancia.

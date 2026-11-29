# ai-assistant

Asistente de IA por clase: responde en español solo con lo dicho en la clase y cita el minuto `[mm:ss]`. Diseño en
[`specs/006-asistente-ia/`](../../specs/006-asistente-ia/), contrato en [`openapi.yaml`](openapi.yaml) y decisión
[ADR-019](../../docs/adr/ADR-019-asistente-ia-rag-con-embeddings-locales.md). Servicio sin estado: PostgreSQL + pgvector
(esquema `ai`, por PgBouncer) y Redis.

## Flujo de una pregunta (`POST /ai/lessons/{lessonId}/chat`, SSE)

1. Validación y transcripción disponible (409 si no) → acceso del estudiante (proyección de `purchase:events`, 403) →
   límite de 20 mensajes/hora (ventana deslizante en Redis, 429 + `Retry-After`).
2. Caché de 24 h por (clase, versión de la transcripción, pregunta normalizada).
3. Embedding de la pregunta → los 5 fragmentos más cercanos **de esa clase** (HNSW coseno). Sin similitud suficiente:
   "no se trató en esta clase" **sin llamar al LLM**.
4. LLM en streaming con tiempo máximo de 20 s e interruptor de circuito (5 fallos abren 30 s). Si falla: evento
   `error` con el aviso en español y la clase sigue funcionando.
5. Eventos: `token`*, `done` (`citations: [{ startSeconds, label }]`, `cached`) o `error`.

## Ingesta

Webhook de Cloudflare Stream `POST /ai/webhooks/stream` (firma `Webhook-Signature`) o `POST /internal/ingest` con
`X-Internal-Token`: subtítulos (VTT) → fragmentos de ~60 s → embeddings → pgvector. Idempotente por hash del VTT.

## Adaptadores (puertos)

| Puerto              | Real                                                                                          | Falso  |
| ------------------- | --------------------------------------------------------------------------------------------- | ------ |
| `EmbeddingProvider` | `EMBEDDING_PROVIDER=local` (Transformers.js, `multilingual-e5-small`)                         | `fake` |
| `LlmProvider`       | `LLM_PROVIDER=openai` (API compatible con OpenAI: `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`) | `fake` |
| `CaptionsClient`    | `CAPTIONS_PROVIDER=cloudflare`                                                                | `fake` |

Las llaves solo van en tu `.env` local. El modelo de embeddings se descarga la primera vez (≈ 120 MB) en
`EMBEDDING_CACHE_DIR`. La imagen usa `node:22-slim` (glibc) porque `onnxruntime-node` no funciona en Alpine.

## Pruebas

```bash
pnpm --filter @eis/ai-assistant test              # unitarias (domain y application ≥ 70 %)
pnpm --filter @eis/ai-assistant test:coverage
pnpm --filter @eis/ai-assistant test:integration  # Testcontainers: PostgreSQL con pgvector y Redis reales
```

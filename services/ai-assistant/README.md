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

Spec 017: ante `lesson.video.staged` (video de un curso vivo aún sin aprobar) se transcribe y se guarda el VTT para
que la Dirección revise con subtítulos, pero **no** se ingiere en el RAG: el asistente nunca responde con contenido sin
aprobar. Al aprobar, `lesson.video.ready` reutiliza esa transcripción e ingiere la clase.

## Adaptadores (puertos)

| Puerto              | Real                                                                                          | Falso  |
| ------------------- | --------------------------------------------------------------------------------------------- | ------ |
| `EmbeddingProvider` | `EMBEDDING_PROVIDER=local` (Transformers.js, `multilingual-e5-small`)                         | `fake` |
| `LlmProvider`       | `LLM_PROVIDER=openai` (API compatible con OpenAI: `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`) | `fake` |
| `CaptionsClient`    | `CAPTIONS_PROVIDER=storage` (spec 015: VTT junto al video en S3/MinIO) o `cloudflare`         | `fake` |
| `Transcriber`       | `TRANSCRIBER=groq` (Whisper; `GROQ_API_KEY`)                                                  | `fake` |

Las llaves solo van en tu `.env` local. El modelo de embeddings se descarga la primera vez (≈ 120 MB) en
`EMBEDDING_CACHE_DIR`. La imagen usa `node:22-slim` (glibc) porque `onnxruntime-node` no funciona en Alpine.

## Pruebas

```bash
pnpm --filter @eis/ai-assistant test              # unitarias (domain y application ≥ 70 %)
pnpm --filter @eis/ai-assistant test:coverage
pnpm --filter @eis/ai-assistant test:integration  # Testcontainers: PostgreSQL con pgvector y Redis reales
```

## Modos de LLM y operación

- **Real**: `LLM_PROVIDER=openai` con `LLM_BASE_URL`, `LLM_MODEL` y `LLM_API_KEY` (p. ej. Groq). Exige base y modelo.
  Un 404 del proveedor suele indicar un modelo retirado: consulta `GET {LLM_BASE_URL}/models`.
  Ejemplo: `llama-3.3-70b-versatile` dejó de responder (404) porque Groq lo retiró de su catálogo; la demo usa
  `openai/gpt-oss-120b`.
- **Simulador**: `docker compose --profile apps --profile llm-stub up -d` con `LLM_BASE_URL=http://llm-stub:4010`.
- **Falso**: `LLM_PROVIDER=fake` (pruebas).
- **Re-ingesta**: al cambiar `EMBEDDING_MODEL` (o el proveedor de embeddings) la siguiente ingesta recalcula la
  clase; repetirla sin cambios devuelve `unchanged`.
- **Modelo de embeddings**: volumen `models` en `/models` (`EMBEDDING_CACHE_DIR`); no se descarga al recrear.
- **Límites**: Groq responde 429 al exceder su cuota; el chat muestra el mensaje de indisponibilidad.
- **Verificar la llave sin imprimirla**: dentro del contenedor, mostrar solo prefijo y longitud de `LLM_API_KEY`.

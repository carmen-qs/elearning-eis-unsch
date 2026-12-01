# Data Model: Asistente IA con LLM real y embeddings reales

## Cambio en el esquema `ai`

### `LessonTranscript` (tabla `lesson_transcripts`, existente)
| Campo | Cambio | Notas |
|---|---|---|
| `LessonTranscript.embeddingModel` (`embedding_model`) | **nuevo**, `VARCHAR(100)`, nullable | Identificador del modelo con el que se calcularon los fragmentos de la clase (`fake-fnv-384`, `Xenova/multilingual-e5-small:q8`). `NULL` en filas anteriores: se considera «otro modelo» y fuerza la re-ingesta. |

Reglas de ingesta (`IngestTranscriptUseCase`): `unchanged` ⇔ `sourceHash` igual **y** `courseId` igual **y** `embeddingModel` igual al del proveedor activo; en otro caso se recalculan todos los fragmentos de la clase (reemplazo en una transacción, sin cambios de esquema en `transcript_chunks`: columna `embedding vector(384)`, índice HNSW existente).

## Caché de respuestas (Redis, no persistente)
Clave: `ai:ans:` + sha256(`lessonId` ∅ `sourceHash` ∅ `modelTag` ∅ pregunta normalizada), con `modelTag = <LLM_MODEL>|<embeddings.modelId>`. TTL 24 h (existente).

## Tipos del puerto
- `EmbeddingProvider.modelId: string` (nuevo).
- `ChunkRepository.transcriptOf(lessonId) → { courseId, sourceHash, embeddingModel: string | null } | null`; `replaceLesson({…, embeddingModel})`.
- `LlmProviderError { status: number }` (nuevo; sin cuerpo de la respuesta).

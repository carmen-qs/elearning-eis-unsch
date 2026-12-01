# Contratos: API y configuración

## API (`services/ai-assistant/openapi.yaml`)
**Sin cambios de contrato.** El chat sigue siendo `POST /ai/lessons/{lessonId}/chat` (SSE: eventos `token` y `done`). Matiz de comportamiento:
`done.citations` contiene solo minutos que existen en los fragmentos usados y que aparecen en la respuesta (o, si el modelo no citó ninguno
válido, los fragmentos usados).

## Variables de entorno (nombres; sin valores)
| Variable | Uso |
|---|---|
| `LLM_PROVIDER` | `fake` (por defecto) \| `openai` (API compatible con OpenAI) |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` | Proveedor real (con `openai` se exigen URL y modelo; la llave es secreta) |
| `LLM_TIMEOUT_MS` | Tiempo máximo de una respuesta (20 000 por defecto) |
| `EMBEDDING_PROVIDER` | `fake` \| `local` |
| `EMBEDDING_MODEL`, `EMBEDDING_CACHE_DIR` | Modelo local y carpeta de caché (en contenedores: `/models`, volumen `models`) |
| `MIN_SIMILARITY` | Umbral de relevancia (0,8 por defecto con `local`; se calibra con preguntas reales) |
| `ALLOW_FAKE_AI` | En producción permite proveedores falsos |

## Compose
- Volumen nombrado `models` → `/models` en `ai-assistant`.
- Perfil `llm-stub` (opcional): simulador de LLM en el puerto 4010 (`LLM_BASE_URL=http://llm-stub:4010`). No se inicia por defecto.

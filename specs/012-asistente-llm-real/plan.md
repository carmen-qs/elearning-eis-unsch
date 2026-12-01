# Implementation Plan: Asistente IA con LLM real y embeddings reales

**Branch**: `feat/llm-real` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/012-asistente-llm-real/spec.md`. Extiende la spec 006 y el ADR-019.

## Summary

El código ya soporta un LLM compatible con OpenAI y embeddings locales (`LLM_PROVIDER=openai`, `EMBEDDING_PROVIDER=local`).
Lo que falta para que funcione de verdad en la demo, y esta feature construye, es:

1. **Re-ingesta real**: hoy `IngestTranscriptUseCase` devuelve `unchanged` si el VTT no cambió, aunque los vectores vengan de
   otro proveedor. Se registra el **modelo de embeddings** de cada clase (`lesson_transcripts.embedding_model`) y se re-ingesta
   si cambia el texto **o** el modelo.
2. **Caché de respuestas ligada al modelo**: la clave incluye el modelo de lenguaje y el de embeddings.
3. **Citas verificadas**: las citas que se devuelven al navegador son solo minutos que existen en los fragmentos usados.
4. **Fallos del proveedor**: 429/5xx/corte/vacío/timeout ⇒ mensaje de indisponibilidad (ya existe); se añaden pruebas explícitas,
   error tipado con el código de estado (solo el código se registra, nunca el cuerpo ni la pregunta) y no se registran preguntas.
5. **Stack de demo**: sin `llm-stub` con LLM real (el simulador pasa a un perfil de compose opcional y versionado),
   volumen para la caché del modelo e5 y la nota para AWS.
6. **Evidencias**: guion local de 3 preguntas con capturas en `.local-evidencias/llm/` (no versionado).

## Technical Context

**Language/Version**: TypeScript, Node 22, Express en `services/ai-assistant` (imagen `node:22-slim`, glibc, apta para onnxruntime).

**Primary Dependencies**: `@huggingface/transformers` (ya en `dependencies`), `fetch` hacia el proveedor; sin SDK.

**Storage**: PostgreSQL esquema `ai` (pgvector) vía PgBouncer; Redis (caché de respuestas, límite). Una migración: columna `embedding_model`.

**Testing**: Vitest unitarias + integración (Testcontainers con `pgvector/pgvector:pg16`); proveedor falso y `fetch` simulado; nada llama a Groq en CI.

**Target Platform**: contenedores Linux sin estado.

**Project Type**: web-service (ai-assistant) + infraestructura de demo (compose).

**Performance Goals**: primer token < 5 s en el 90 % de las preguntas con Groq disponible (medición manual); recuperación vectorial ya acotada por HNSW.

**Constraints**: demo en WSL con 6 GB (el modelo local q8 añade del orden de 300–500 MB al servicio); llaves nunca impresas ni versionadas.

**Scale/Scope**: 20 mensajes/hora por estudiante (existente); decenas de clases en la demo.

## Constitution Check

| Principio | Cumple | Nota |
|---|---|---|
| I Sin estado | ✅ | El modelo es solo caché de disco recreable; el estado sigue en Postgres/Redis. |
| II Hexagonal | ✅ | `EmbeddingProvider` gana `modelId`; el LLM sigue tras `LlmProvider`; adaptador real y falso. |
| III Spec primero | ✅ | Spec → plan → tareas → analyze → aprobación antes de implementar. |
| IV Prueba primero | ✅ | Cada cambio parte de una prueba que falla; cobertura ≥ 70 % en application/domain. |
| V Contratos primero | ✅ | Sin cambios de API (ver `contracts/`); si cambia, se actualiza `openapi.yaml` antes. |
| VI Datos | ✅ | Migración versionada, esquema propio, acceso por PgBouncer. |
| VII Seguridad | ✅ | Llaves por entorno; registros sin llaves ni preguntas; prompt trata la pregunta como dato. |
| VIII UX | ✅ | Mensajes en español; el chat no se rompe ante fallos. |
| IX Observabilidad | ✅ | Se registra el código de estado del proveedor y el modelo, nunca el contenido. |
| X Simplicidad | ✅ | Sin SDK ni servicios nuevos; el simulador pasa a perfil opcional. |

Sin violaciones. Re-evaluado tras el diseño: sin cambios.

## Project Structure

### Documentation (this feature)

```text
specs/012-asistente-llm-real/
├── spec.md · plan.md · research.md · data-model.md · quickstart.md
├── contracts/api-and-config.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks
```

### Source Code

```text
services/ai-assistant/
├── Dockerfile                                       # crea /models (propietario node) para el volumen
├── prisma/schema.prisma + migrations/               # lesson_transcripts.embedding_model
└── src/
    ├── application/ports/index.ts                   # EmbeddingProvider.modelId; ChunkRepository.transcriptOf → embeddingModel
    ├── application/use-cases/ingest-transcript.ts   # re-ingesta si cambia texto o modelo
    ├── application/use-cases/ask-question.ts        # caché con etiqueta de modelos; citas verificadas
    ├── domain/citations.ts                          # NUEVO: extrae [mm:ss] de la respuesta y las valida
    ├── infrastructure/ai/{fake,transformers}-embeddings.ts   # modelId
    ├── infrastructure/ai/openai-compatible-llm.ts   # LlmProviderError con status (sin cuerpo)
    ├── infrastructure/config.ts                     # etiqueta de modelos (LLM_MODEL + EMBEDDING_MODEL)
    └── infrastructure/prisma/repositories.ts        # guarda y lee embedding_model
infra/
├── docker-compose.yml                               # volumen `models`, perfil `llm-stub`
├── llm-stub/server.mjs                              # simulador versionado (solo perfil llm-stub)
└── README.md                                        # modos de LLM, re-ingesta, límites de Groq
docs/adr/ADR-021-asistente-con-llm-real.md           # re-ingesta por modelo, caché por modelo, citas verificadas
services/ai-assistant/README.md                      # variables, re-ingesta, volumen, 429
```

**Structure Decision**: sin servicios nuevos; cambios en `ai-assistant` y en la infraestructura de demo.

## Diseño por tema

- **Modelo de embeddings registrado**: `EmbeddingProvider.modelId` (`fake-fnv-384` o `Xenova/multilingual-e5-small:q8`). La ingesta guarda
  `embedding_model` junto a `source_hash`. Filas existentes quedan con `NULL` ⇒ se consideran distintas ⇒ se re-ingestan.
  `unchanged` solo si coinciden hash de texto, curso **y** modelo.
- **Caché**: `ai:ans:<sha256(lessonId, sourceHash, modelTag, pregunta normalizada)>` con `modelTag = LLM_MODEL|modelId de embeddings`.
  Cambiar de modelo cambia la clave, sin necesidad de vaciar Redis.
- **Citas verificadas**: se extraen las referencias `[mm:ss]` de la respuesta; las citas devueltas en el evento `done` son los fragmentos
  usados cuyo inicio coincide con alguna referencia; si el modelo no citó ninguna que exista, se devuelven los fragmentos usados
  (el texto ya emitido no se reescribe; el navegador solo enlaza minutos presentes en `citations`).
- **Umbral de similitud**: `MIN_SIMILARITY` (0,8 por defecto con `local`). Con e5 real el umbral se **calibra** en la fase de evidencias con
  preguntas sobre el material, no tratadas y ajenas; se documenta el valor elegido. Es la defensa principal contra invenciones y contra
  preguntas ajenas (no se llama al LLM).
- **Fallos del proveedor**: `OpenAiCompatibleProvider` lanza `LlmProviderError(status)`; el caso de uso lo traduce a la indisponibilidad
  (mensaje existente) y registra solo `status`. 429/5xx cuentan para el interruptor (5 fallos ⇒ 30 s abierto).
- **Registros**: pruebas que comprueban que ninguna llamada al logger contiene la pregunta ni la llave.
- **Re-ingesta operativa**: el efecto se produce al ingestar (webhook de subtítulos o script). Para la demo se usa el script local de
  ingesta (subtítulos falsos) tras cambiar a `EMBEDDING_PROVIDER=local` y borrar las respuestas guardadas no hace falta (clave nueva).
  Un comando de reindexado general queda fuera de alcance (spec 014).
- **Stack de demo**: `llm-stub` deja de ser un contenedor suelto: pasa a un servicio de compose con `profiles: [llm-stub]` y su código
  versionado en `infra/llm-stub/`; con `LLM_PROVIDER=openai` y llave real no se inicia. Volumen `models` montado en `/models`
  (`EMBEDDING_CACHE_DIR=/models`); la imagen crea `/models` con propietario `node`.
- **AWS (anotado)**: incluir el modelo en la imagen (paso de build que descarga a `/models`) o EFS; ver `.local-evidencias/pendientes-spec-013.md`.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Umbral 0,8 mal calibrado con e5 real | Calibrar con preguntas reales (evidencias); `MIN_SIMILARITY` ajustable; se documenta el valor. |
| Memoria con el modelo local en 6 GB | Medir `docker stats`; límite de memoria del servicio; q8 ya es la variante ligera. |
| Descarga del modelo falla (sin Internet / Hugging Face) | Error ⇒ indisponibilidad temporal, no caída; reintento en la siguiente llamada (ya implementado). |
| Límites de Groq (429) | Indisponibilidad amable + interruptor; caché 24 h reduce llamadas. |
| Llave duplicada en `.env` (línea vacía y línea con valor) | Verificar en el contenedor (solo longitud) cuál prevalece; avisar al usuario, no editar su `.env`. |

## Complexity Tracking

Sin violaciones de la constitución.

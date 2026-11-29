# Tasks: Asistente IA

`G` = `services/ai-assistant`. Pruebas antes de la implementación; cobertura ≥ 70 % en domain y application.

- [x] T001 Setup: package.json (Transformers.js), vitest, prisma, tsconfig, Dockerfile, variables, compose, nginx, CI, `pnpm-workspace.yaml` (builds de onnxruntime/sharp desactivados)
- [x] T002 Esquema Prisma y migración (pgvector, HNSW, índices)
- [x] T003 [P] Pruebas de dominio: `TranscriptChunker` (VTT → ~60 s), `PromptBuilder`, normalización de preguntas, formato mm:ss, umbral
- [x] T004 [P] Pruebas de adaptadores: `FakeEmbeddingProvider`, `OpenAiCompatibleProvider` (servidor HTTP simulado: streaming, error, timeout), `CircuitBreaker`, `CloudflareCaptionsClient` (simulado), firma del webhook, configuración
- [x] T005 Dominio, puertos, configuración, adaptadores y arnés de integración (Postgres con pgvector + Redis)
- [x] T006 [P] [US3] Pruebas de ingesta (idempotencia por hash, reemplazo, webhook 401, pendiente)
- [x] T007 [US3] `IngestTranscriptUseCase`, webhook y endpoint interno; endpoint interno del catálogo por video
- [x] T008 [P] [US1] Pruebas del chat (streaming, citas, no tratado sin LLM, caché, 403/409/400, aislamiento entre clases)
- [x] T009 [US1] `AskQuestionUseCase`, SSE y consumidor de `purchase:events`
- [x] T010 [P] [US2] Pruebas de límite (20/h, concurrencia, Retry-After), fallo del LLM, interruptor
- [x] T011 [US2] Límite deslizante, caché, interruptor
- [x] T012 Contrato Ajv, mensajes en español, README, k6 opcional, revisión de seguridad/arquitectura, lint, typecheck, cobertura, PgBouncer

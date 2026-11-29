# Tasks: Asistente IA

`G` = `services/ai-assistant`. Pruebas antes de la implementación; cobertura ≥ 70 % en domain y application.

- [ ] T001 Setup: package.json (Transformers.js), vitest, prisma, tsconfig, Dockerfile, variables, compose, nginx, CI, `pnpm-workspace.yaml` (builds de onnxruntime/sharp desactivados)
- [ ] T002 Esquema Prisma y migración (pgvector, HNSW, índices)
- [ ] T003 [P] Pruebas de dominio: `TranscriptChunker` (VTT → ~60 s), `PromptBuilder`, normalización de preguntas, formato mm:ss, umbral
- [ ] T004 [P] Pruebas de adaptadores: `FakeEmbeddingProvider`, `OpenAiCompatibleProvider` (servidor HTTP simulado: streaming, error, timeout), `CircuitBreaker`, `CloudflareCaptionsClient` (simulado), firma del webhook, configuración
- [ ] T005 Dominio, puertos, configuración, adaptadores y arnés de integración (Postgres con pgvector + Redis)
- [ ] T006 [P] [US3] Pruebas de ingesta (idempotencia por hash, reemplazo, webhook 401, pendiente)
- [ ] T007 [US3] `IngestTranscriptUseCase`, webhook y endpoint interno; endpoint interno del catálogo por video
- [ ] T008 [P] [US1] Pruebas del chat (streaming, citas, no tratado sin LLM, caché, 403/409/400, aislamiento entre clases)
- [ ] T009 [US1] `AskQuestionUseCase`, SSE y consumidor de `purchase:events`
- [ ] T010 [P] [US2] Pruebas de límite (20/h, concurrencia, Retry-After), fallo del LLM, interruptor
- [ ] T011 [US2] Límite deslizante, caché, interruptor
- [ ] T012 Contrato Ajv, mensajes en español, README, k6 opcional, revisión de seguridad/arquitectura, lint, typecheck, cobertura, PgBouncer

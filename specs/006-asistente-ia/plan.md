# Implementation Plan: Asistente IA

**Branch**: `006-asistente-ia` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

## Summary

Servicio `services/ai-assistant` hexagonal y sin estado. **Ingesta**: VTT → `TranscriptChunker` (~60 s) →
`EmbeddingProvider` (384 dim) → `ai.transcript_chunks` (pgvector, índice HNSW coseno). **Consulta**: acceso (proyección
de `purchase:events`) → límite deslizante en Redis → caché de 24 h → embedding de la pregunta → top-5 por `lesson_id` →
`PromptBuilder` → `LlmProvider.stream` con interruptor de circuito y tiempo máximo → SSE. Ver ADR-019.

## Technical Context

TypeScript 5.9 estricto, Node 22, Express 5, Zod 4, Prisma 7.10.1 (consultas vectoriales con SQL crudo),
`@huggingface/transformers` (embeddings locales), `fetch` nativo para LLM y Cloudflare. PostgreSQL 16 + pgvector,
esquema `ai`; Redis (límite, caché, acceso, stream de compras). Pruebas: Vitest, Supertest, Testcontainers.

## Constitution Check

| Principio     | Cumplimiento                                                                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I Sin estado  | Límite, caché y acceso en Redis/PostgreSQL; el modelo de embeddings se carga por instancia (solo lectura)                                                   |
| II Hexagonal  | `LlmProvider`, `EmbeddingProvider`, `CaptionsClient`, `ChunkRepository`, `RateLimiter`, `AnswerCache`, `CircuitBreaker`, `Clock` con adaptador real y falso |
| III–V         | spec → plan → tareas; pruebas primero; `openapi.yaml`                                                                                                       |
| VI Datos      | Esquema `ai`; pgvector; la clase y el curso se resuelven por API interna del catálogo                                                                       |
| VII Seguridad | Zod; acceso por inscripción; webhook firmado; token de servicio; búsqueda siempre filtrada por clase; prompt con delimitadores contra inyección             |
| X Simplicidad | OpenAI-compatible + Transformers.js local (sin servicio de embeddings aparte); ADR-019                                                                      |

## Decisiones autónomas del plan

- **DA-P1** Umbral de similitud: depende del modelo. Con `multilingual-e5-small` real se midió ≈ 0.73 para textos sin relación y ≈ 0.89 para textos relacionados, así que el valor por defecto es 0.80 con embeddings locales (0.30 con el falso); configurable con `MIN_SIMILARITY`.
- **DA-P2** Prefijos E5: `query: ` para preguntas y `passage: ` para fragmentos (requisito del modelo).
- **DA-P3** Mensajes por ventana deslizante: ZSET `ai:rl:{uid}` con marcas de tiempo, script Lua atómico.
- **DA-P4** Inyección de prompt: la transcripción y la pregunta van entre delimitadores; la instrucción del sistema indica tratarlas como datos. No hay herramientas ni acciones: el peor caso es una respuesta inapropiada, no una acción.
- **DA-P5** Mapeo video→clase para el webhook: endpoint interno del catálogo `GET /internal/lessons/by-video/{uid}`.

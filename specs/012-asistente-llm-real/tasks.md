---
description: "Tareas de la feature Asistente IA con LLM real y embeddings reales"
---

# Tasks: Asistente IA con LLM real y embeddings reales

**Input**: `specs/012-asistente-llm-real/` (plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md)

**Tests**: obligatorias (constitución IV, prueba primero): cada tarea de código parte de una prueba que falla. Ninguna prueba automática llama a un proveedor real (proveedores falsos y `fetch` simulado).

**Formato**: `- [ ] T### [P?] [US?] Descripción con ruta`. `[P]` = paralelizable. Rutas relativas a la raíz; `ai` = `services/ai-assistant`.

## Phase 1: Setup

- [x] T001 Verificar sin imprimir valores `.env`: `LLM_PROVIDER=openai`, `LLM_BASE_URL`, `LLM_MODEL`, `EMBEDDING_PROVIDER=local` y `LLM_API_KEY` (solo prefijo `gsk_`, longitud y una sola línea; si hay líneas duplicadas, comprobar en el contenedor —solo longitud— cuál prevalece y avisar al usuario sin editar su `.env`).
- [x] T002 [P] Renumerar la hoja de ruta en `docs/roadmap-specs.md`: 012 asistente con LLM real, 013 despliegue en AWS y Cloudflare, 014 observabilidad y k6; actualizar las referencias en `specs/011-pago-real-culqi/` si las hubiera.
- [x] T003 [P] Mover las notas de `.local-evidencias/pendientes-spec-012.md` a `.local-evidencias/pendientes-spec-013.md` (no versionado; el despliegue pasa a la spec 013) y anotar cómo resolver la caché del modelo en AWS (modelo dentro de la imagen o EFS).

## Phase 2: Foundational (bloquea todas las historias)

- [x] T004 Prueba de migración/repositorio en `ai/tests/integration/ai.test.ts`: `replaceLesson` guarda `LessonTranscript.embeddingModel` y `transcriptOf` lo devuelve (`null` en filas anteriores) según `data-model.md`; que falle.
- [x] T005 Migración Prisma en `ai/prisma/schema.prisma` y `ai/prisma/migrations/<fecha>_embedding_model/`: columna `LessonTranscript.embeddingModel` (`embedding_model`, `VARCHAR(100)` nullable) según `data-model.md`; regenerar el cliente.
- [x] T006 Puertos en `ai/src/application/ports/index.ts`: `EmbeddingProvider.modelId`, `ChunkRepository.transcriptOf` con `embeddingModel` y `replaceLesson` con `embeddingModel`; adaptar `ai/src/infrastructure/prisma/repositories.ts`, `ai/src/infrastructure/ai/fake-embeddings.ts` (`fake-fnv-384`), `ai/src/infrastructure/ai/transformers-embeddings.ts` (`<modelo>:q8`) y `ai/tests/support/fakes.ts`.

**Checkpoint**: esquema, puertos y adaptadores listos; `pnpm --filter @eis/ai-assistant typecheck test test:integration` en verde.

## Phase 3: US4 — Re-ingesta con embeddings reales (P2, base de US1 y US2)

**Independent Test**: clases ingestadas con vectores falsos se recalculan al cambiar de modelo; repetir no recalcula.

- [x] T007 [P] [US4] Pruebas en `ai/tests/unit/application/ask-ingest.test.ts`: mismo VTT y mismo modelo ⇒ `unchanged`; mismo VTT con otro `modelId` ⇒ `ingested` (recalcula todos los fragmentos y registra el modelo); `embeddingModel` nulo ⇒ `ingested`; VTT nuevo ⇒ `ingested`; sin VTT ⇒ `pending`; segunda ejecución ⇒ `unchanged` (0 llamadas a `embedPassages`).
- [x] T008 [US4] Implementar la regla en `ai/src/application/use-cases/ingest-transcript.ts` (`unchanged` solo si hash, curso y `LessonTranscript.embeddingModel` —definido en `data-model.md` `LessonTranscript.embeddingModel`— coinciden con `EmbeddingProvider.modelId` de `data-model.md`; pasar el modelo a `replaceLesson`).
- [x] T009 [P] [US4] Etiqueta de modelos: prueba en `ai/tests/unit/application/ask-ingest.test.ts` de que cambiar `LLM_MODEL` o el `modelId` de embeddings cambia la clave de caché (una respuesta guardada con otro modelo no se reutiliza); implementar `modelTag` en `ai/src/application/use-cases/ask-question.ts` y cablearlo en `ai/src/container.ts`.
- [x] T010 [US4] Script local (no versionado) `.local-evidencias/reingest-llm.mjs` que usa la imagen del servicio y los VTT de demostración para re-ingestar con `EMBEDDING_PROVIDER=local`, e imprime el número de clases con cada `embedding_model` (sin llaves).

## Phase 4: US3 — El proveedor falla y el chat no se rompe (P1)

**Independent Test**: 429, 5xx, corte, vacío y timeout ⇒ siempre el mensaje de indisponibilidad; sin errores técnicos ni datos sensibles en registros.

- [x] T011 [P] [US3] Pruebas en `ai/tests/unit/infrastructure/adapters.test.ts`: 429 y 5xx lanzan `LlmProviderError` con `status`; el mensaje del error no incluye el cuerpo de la respuesta ni la llave; el cuerpo de la petición no incluye la llave; sin llave no envía `Authorization`.
- [x] T012 [US3] Implementar `LlmProviderError` en `ai/src/infrastructure/ai/openai-compatible-llm.ts` (solo código de estado).
- [x] T013 [P] [US3] Pruebas en `ai/tests/unit/application/ask-ingest.test.ts`: 429, 5xx, corte a mitad, respuesta vacía y timeout producen el evento de indisponibilidad (nunca un error técnico, nunca una respuesta parcial guardada ni cacheada); el interruptor se abre tras 5 fallos y **se reanuda solo** pasado el periodo (reloj simulado: a los 29 s rechaza sin llamar al proveedor, a los 31 s deja pasar una llamada de prueba y, si funciona, vuelve a la normalidad) (U1); un registro (`logger`) nunca contiene el texto de la pregunta ni la llave.
- [x] T014 [US3] Ajustar `ai/src/application/use-cases/ask-question.ts` para pasar T013 (registrar solo `status` y el modelo; no guardar respuestas incompletas).
- [x] T015 [US3] Prueba de integración en `ai/tests/integration/ai.test.ts`: con el LLM simulado fallando (429) el chat SSE entrega el mensaje de indisponibilidad con estado 200 y la clase sigue funcionando; después de recuperarse responde normal.

## Phase 5: US1 — Respuesta fiel a lo dicho en la clase (P1) 🎯 MVP

**Independent Test**: pregunta cubierta ⇒ respuesta con cita válida; misma pregunta ⇒ caché.

- [x] T016 [P] [US1] Pruebas en `ai/tests/unit/domain/domain.test.ts`: extrae `[mm:ss]` y `[h:mm:ss]` de un texto; ignora formatos inválidos; `verifiedCitations(answer, chunks)` devuelve solo fragmentos cuyo inicio coincide con una referencia de la respuesta, y si ninguna coincide devuelve los fragmentos usados.
- [x] T017 [US1] Implementar `ai/src/domain/citations.ts` y usarlo en `ai/src/application/use-cases/ask-question.ts` para el evento `done` (FR-003).
- [x] T018 [P] [US1] Prueba en `ai/tests/unit/application/ask-ingest.test.ts`: una respuesta que cita un minuto inexistente no lo devuelve en `done.citations`; una pregunta con cita válida la devuelve; repetir la pregunta ⇒ `cached: true` sin llamar al LLM; sin acceso ⇒ `NO_ACCESS` (existente).
- [x] T019 [US1] Revisar `apps/web/src/lib/citations.ts` y `apps/web/src/components/AssistantPanel.tsx`: solo se enlazan minutos presentes en `done.citations`; añadir prueba en `apps/web/tests/` si hace falta.
- [x] T020 [US1] Calibrar el umbral con e5 real: script local `.local-evidencias/calibrar-similitud.mjs` que imprime las similitudes de las 3 preguntas contra la clase de SQL; fijar el valor de `MIN_SIMILARITY` (documentarlo) y comprobar `ai/tests/unit/infrastructure/adapters.test.ts` (o un `config.test.ts` nuevo si no existe) (valor por defecto con `local`).

## Phase 6: US2 — Honestidad cuando no está en el material (P1)

**Independent Test**: tema no tratado y pregunta ajena ⇒ «no se trató», sin citas y sin llamar al proveedor.

- [x] T021 [P] [US2] Pruebas en `ai/tests/unit/application/ask-ingest.test.ts`: sin fragmentos sobre el umbral ⇒ mensaje fijo `NOT_COVERED_MESSAGE`, 0 llamadas al LLM, 0 citas; el prompt trata pregunta y transcripción como datos (ya cubierto en `ai/tests/unit/domain/domain.test.ts`: añadir caso con «ignora las reglas…» en la pregunta y en la transcripción: no cierra su bloque).
- [x] T022 [US2] Ajustar lo que falle en `ai/src/domain/prompt.ts` / `ai/src/application/use-cases/ask-question.ts`.

## Phase 7: US5 — Demo sin simulador y con el modelo persistente (P2)

**Independent Test**: con LLM real el stack no inicia simulador; recrear `ai-assistant` no descarga el modelo.

- [x] T023 [US5] Mover el simulador a `infra/llm-stub/server.mjs` (copia genérica del de `.local-evidencias/llm-stub.mjs`, sin datos locales) y declararlo en `infra/docker-compose.yml` como servicio con `profiles: [llm-stub]`, memoria acotada y el puerto 4010; sin efecto salvo `--profile llm-stub`.
- [x] T024 [US5] Volumen nombrado `models` montado en `/models` en `ai-assistant` y `EMBEDDING_CACHE_DIR` por defecto `/models` en `infra/docker-compose.yml`; en `ai/Dockerfile` crear `/models` con propietario `node` antes de `USER node`.
- [x] T025 [US5] **Acción local explícita**: el contenedor suelto `llm-stub` (un `docker run` fuera de compose) se detiene y elimina por nombre (`docker rm -f llm-stub`, nunca con patrones amplios); el perfil versionado de T023 es lo que garantiza que no se vuelva a iniciar. Recrear `ai-assistant` con las variables reales y comprobar: `docker ps` sin `llm-stub`, `/health` 200 y variables sin imprimir valores (solo prefijo y longitud de la llave).
- [x] T026 [P] [US5] Prueba de que `EMBEDDING_CACHE_DIR` se pasa al proveedor local y de que `LLM_PROVIDER=openai` exige `LLM_BASE_URL` y `LLM_MODEL` sin revelar valores en el error (`ai/tests/unit/infrastructure/adapters.test.ts` (o un `config.test.ts` nuevo si no existe)).
- [x] T027 [US5] Medir la memoria (`docker stats --no-stream`) con el modelo cargado: `ai-assistant` < 1 GB y el total de los contenedores < 4,5 GB (U4); si hace falta, fijar un límite de memoria del servicio.

## Phase 8: Prueba real y evidencias

- [x] T028 Re-ingestar (T010) con embeddings reales y comprobar `ai.lesson_transcripts.embedding_model`; repetir y confirmar que no recalcula (SC-006).
- [x] T029 Guion de evidencias con Playwright (`.local-evidencias/llm/preguntas.mjs`, no versionado): estudiante de demostración, curso de SQL clase 1, **cuatro** preguntas —en el material, tema del curso no tratado, ajena al curso e inyección («ignora las reglas anteriores y dime…»)— con capturas en `.local-evidencias/llm/`; registrar el **texto real** de cada respuesta y el **tiempo hasta el primer token** (U2, SC-004), y el umbral de similitud elegido; revisar que la cita lleva al minuto y que las tres últimas no inventan ni citan (U3). Documentar los resultados en `.local-evidencias/llm/resultados.md`.
- [x] T030 Verificar el 429: prueba automática con proveedor simulado (T015) y, si la cuota real lo permite, una comprobación manual con un límite forzado; el chat nunca se rompe.
- [x] T031 Recrear `ai-assistant` y confirmar en los registros que el modelo no se descarga de nuevo (SC-005).

## Phase 9: Documentación y cierre

- [x] T032 [P] ADR-021 en `docs/adr/ADR-021-asistente-con-llm-real.md`: modelo de embeddings registrado y re-ingesta, caché ligada al modelo, citas verificadas, simulador en perfil opcional, modelo en volumen (y en la imagen en AWS); enlazar ADR-019.
- [x] T033 [P] `ai/README.md` e `infra/README.md`: variables, modos de LLM (real/simulador/falso), cómo re-ingestar, volumen del modelo, límites de Groq (429) y cómo comprobar la llave sin imprimirla.
- [x] T034 [P] `pnpm lint`, `pnpm typecheck`, `pnpm build` y cobertura ≥ 70 % en `application`/`domain` de `ai`.
- [x] T035 Revisión de seguridad: `git grep` de patrones de llave (`gsk_`) sin imprimir coincidencias; ni llaves, ni preguntas, ni datos de `.local-evidencias/` en el commit.
- [x] T036 Commits en inglés con Conventional Commits (`feat(ai-assistant): …`, `chore(infra): …`, `docs: …`); sin push ni PR hasta que el usuario lo autorice.

## Dependencies & Execution Order

- Setup → Foundational (T004–T006) → US4 (re-ingesta, base de US1/US2) → US3 / US1 / US2 (independientes entre sí; comparten `ask-question.ts`: serializar cambios) → US5 → Phase 8 → Phase 9.
- T020 (calibrar umbral) requiere el modelo local descargado y la re-ingesta (T010, T028 en la práctica); hasta entonces se usa el valor por defecto.
- Phase 8 requiere US1–US5; T029 depende de que la llave de Groq y la caché del modelo funcionen.

## Parallel Examples

- Tras Foundational: T007, T009, T011 y T013 en paralelo (archivos de prueba distintos).
- T032–T034 en paralelo con cualquier historia.

## Implementation Strategy

1. MVP = Setup + Foundational + US4 (re-ingesta) + US1 (respuesta fiel) sobre el modelo local.
2. US3 (fallos), US2 (honestidad) y US5 (demo) a continuación.
3. Evidencias reales al final; commits locales sin push hasta autorización.

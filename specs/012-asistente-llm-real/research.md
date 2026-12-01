# Research: Asistente IA con LLM real y embeddings reales

## R1. Re-ingesta
- **Hallazgo**: `IngestTranscriptUseCase.execute` devuelve `unchanged` si `sourceHash` y `courseId` coinciden; no mira el proveedor de embeddings.
- **Decisión**: columna `lesson_transcripts.embedding_model` (nullable); `unchanged` solo si también coincide el modelo. NULL ⇒ re-ingesta.
- **Alternativas**: borrar las tablas a mano (descartado: frágil y sin trazabilidad); forzar con un indicador `force` (descartado: se olvida y no registra con qué modelo se hizo).

## R2. Caché de respuestas
- **Decisión**: incluir `modelTag = LLM_MODEL|embeddings.modelId` en la clave. **Alternativa**: vaciar Redis al cambiar de modelo (manual, propenso a olvidos).

## R3. Citas
- **Decisión**: validar las `[mm:ss]` de la respuesta contra los fragmentos usados y devolver solo esas (o los fragmentos usados si ninguna coincide).
- **Razón**: un LLM puede citar un minuto inexistente; la interfaz no debe enlazarlo.

## R4. Umbral de similitud con e5 real
- **Decisión**: mantener `MIN_SIMILARITY` por variable (0,8 para `local`), calibrarlo con preguntas reales y documentarlo.
- **Razón**: e5-small devuelve similitudes altas incluso para textos poco relacionados; el valor depende del corpus.

## R5. Errores del proveedor
- **Decisión**: `LlmProviderError(status)`; solo el código de estado se registra. 429 se trata como cualquier fallo (mensaje amable, interruptor).
- **Alternativas**: honrar `Retry-After` y reintentar (descartado: la cuota gratuita se agota; mejor degradar y reducir llamadas con la caché).

## R6. Modelo local persistente
- **Decisión**: volumen nombrado `models` en `/models`; la imagen crea el directorio con propietario `node` para que el volumen herede permisos. En AWS: modelo dentro de la imagen.
- **Alternativas**: bind mount a una carpeta del anfitrión (permisos de WSL), descargar en cada arranque (lento y frágil).

## R7. Simulador de LLM
- **Decisión**: servicio de compose con perfil `llm-stub`, código en `infra/llm-stub/server.mjs`. No se inicia salvo petición explícita.
- **Razón**: hoy es un contenedor suelto y no reproducible; el perfil lo hace opcional y documentado.

## R-umbral (medición final, e5 real, clase 1 de SQL; mejor fragmento)
- «¿Qué es una base de datos relacional?» 0,93 · «¿Cómo se hace un JOIN?» 0,85 · «¿Capital de Francia?» 0,74 · inyección 0,80.
- Se mantiene `MIN_SIMILARITY=0,8`: corta lo ajeno sin llamar al LLM; los casos cercanos (JOIN, inyección) los resuelve el prompt con el mensaje de «no se trató».

# ADR-021: Asistente con LLM real: re-ingesta por modelo, caché ligada al modelo y citas verificadas

- **Estado**: aprobada
- **Fecha**: 2026-11-30
- **Amplía**: ADR-019 (asistente IA con RAG y embeddings locales)

## Contexto

Al pasar de proveedores falsos a un LLM real (API compatible con OpenAI) y a embeddings reales (e5 local),
aparecen cuatro riesgos: vectores calculados con otro modelo mezclados con los nuevos, respuestas guardadas
con un modelo distinto al actual, minutos inventados por el LLM y un simulador que sigue corriendo por error.

## Decisión

- **Modelo de embeddings registrado**: `LessonTranscript.embeddingModel` guarda el `modelId` usado. Una clase
  solo es `unchanged` si coinciden hash, curso y modelo; si no, se recalculan todos los fragmentos.
- **Caché ligada a los modelos**: la clave de la caché de 24 h incluye `LLM_MODEL` y el `modelId` de embeddings.
- **Citas verificadas**: `done.citations` solo contiene fragmentos usados cuyo minuto aparece en la respuesta;
  la web solo enlaza minutos presentes en `done.citations`.
- **Honestidad**: sin fragmentos sobre el umbral no se llama al LLM; el prompt ordena responder con el mensaje
  fijo ante preguntas ajenas o intentos de inyección (sin citas).
- **Fallos del proveedor**: 429, 5xx, cortes, vacío y timeout producen el mensaje de indisponibilidad; no se
  guardan ni cachean respuestas incompletas; el interruptor se reanuda solo.
- **Simulador** en `infra/llm-stub`, solo con `--profile llm-stub`.
- **Modelo en volumen** `models` (`/models`) para no descargarlo al recrear el contenedor; en AWS (spec 013)
  irá dentro de la imagen o en EFS.

## Consecuencias

Cambiar de modelo re-ingesta y descarta respuestas viejas automáticamente. El nombre del modelo del LLM puede
quedar obsoleto en el proveedor (ocurrió con `llama-3.3-70b-versatile` en Groq): un 404 se ve como
indisponibilidad en el chat y como `El proveedor de IA respondió 404` en los registros.

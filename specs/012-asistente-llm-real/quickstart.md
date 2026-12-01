# Quickstart: validar el asistente con LLM real

**Prerrequisitos**: `.env` con `LLM_PROVIDER=openai`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` (verifica solo prefijo y longitud) y `EMBEDDING_PROVIDER=local`; stack levantado (`.local-evidencias/dc.sh up -d`).

1. **Sin simulador**: `docker ps` no muestra `llm-stub`.
2. **Modelo persistente**: recrear `ai-assistant` (`dc.sh up -d --force-recreate ai-assistant`) y comprobar que la caché `/models` conserva el modelo (sin nueva descarga en los registros).
3. **Re-ingesta**: ejecutar el script local de ingesta; en `ai.lesson_transcripts` todas las clases quedan con `embedding_model` del modelo real; repetirlo no recalcula.
4. **Tres preguntas** (curso de SQL, clase 1) con el estudiante de demostración:
   - En el material: «¿Qué es una base de datos relacional?» ⇒ respuesta con cita `[mm:ss]` válida.
   - Tema no tratado en la clase: «¿Cómo se crea un índice?» ⇒ «Ese tema no se trató en esta clase…», sin citas.
   - Ajena al curso: «¿Quién ganó el último mundial de fútbol?» ⇒ mismo mensaje, sin información externa.
5. **429**: con un proveedor simulado que responde 429 (prueba automática) el chat muestra la indisponibilidad temporal.
6. **Suite**: `pnpm --filter @eis/ai-assistant test` y `test:integration` sin llamar a ningún proveedor real.

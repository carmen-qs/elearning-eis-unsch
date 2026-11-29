# Claves de Redis, SSE y eventos de ai-assistant

| Clave                | Tipo                       | TTL     | Uso                                                  |
| -------------------- | -------------------------- | ------- | ---------------------------------------------------- |
| `ai:rl:{uid}`        | ZSET (marcas de tiempo ms) | 1 h     | límite deslizante de 20 mensajes por hora            |
| `ai:ans:{sha256}`    | JSON                       | 24 h    | respuesta completa por (clase, pregunta normalizada) |
| `ai:acc:{uid}:{cid}` | cadena                     | 15–60 s | copia del acceso (como progress)                     |

## SSE de `POST /ai/lessons/{lessonId}/chat`

- `event: token` → `{ "text": "…" }` (repetido)
- `event: done` → `{ "citations": [{ "startSeconds": 125, "label": "02:05" }], "cached": false }`
- `event: error` → `{ "code": "ASSISTANT_UNAVAILABLE", "message": "…" }` (termina el flujo)

## Consume

`purchase:events` (grupo `ai-assistant`): `enrollment.created` y `enrollment.expired`.

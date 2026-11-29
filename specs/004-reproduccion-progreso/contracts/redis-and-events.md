# Claves de Redis y eventos de progress

| Clave                      | Tipo                                                     | TTL   | Uso                                             |
| -------------------------- | -------------------------------------------------------- | ----- | ----------------------------------------------- |
| `progress:acc:{uid}:{cid}` | cadena (`0` o epoch ms de vencimiento; `-` = sin acceso) | 60 s  | copia del acceso del estudiante                 |
| `progress:outline:{cid}`   | JSON                                                     | 300 s | temario del catálogo (lecciones, duración, UID) |
| `progress:hb:{uid}:{lid}`  | hash `p`,`c`,`v`,`cid`,`t`                               | 1 h   | último latido sin volcar                        |
| `progress:dirty`           | conjunto `uid                                            | lid`  | —                                               | latidos pendientes de volcar |
| `progress:rl:{uid}:{lid}`  | cadena                                                   | 5 s   | límite de 1 latido por 5 s por clase            |

## Stream `progress:events`

`XADD ... MAXLEN ~ 10000` con `type`, `occurredAt`, `requestId`, `payload`.

- **`course.completed`**: `{ userId, courseId, completedAt, progressPct }`.

## Consume

`purchase:events` (grupo `progress`): `enrollment.created` y `enrollment.expired`.

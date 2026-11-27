# Pruebas de carga

Escenarios [k6](https://k6.io) para validar la alta concurrencia. No forman parte del CI: necesitan
un entorno parecido al real (varias réplicas de cada servicio).

## auth: 5 000 inicios de sesión por minuto (`auth-login.js`)

Mide los criterios de éxito de la especificación:

| Criterio | Fase     | Umbral                                              |
| -------- | -------- | --------------------------------------------------- |
| SC-002   | `normal` | p95 de `POST /login` < 1 s (600 inicios por minuto) |
| SC-003   | `peak`   | p95 < 3 s y < 1 % de errores con 5 000 por minuto   |

Si algún umbral no se cumple, k6 termina con código distinto de cero.

```bash
# 1. Infraestructura y servicio auth (ver specs/001-modulo-autenticacion/quickstart.md)
# 2. Sembrar 5 000 cuentas verificadas (solo en entornos de prueba)
DIRECT_URL=postgresql://eis:***@localhost:5432/eis node services/auth/scripts/seed-load-users.mjs 5000
# 3. Ejecutar (la fase normal dura DURATION y el pico empieza después)
k6 run -e BASE_URL=http://localhost:8080/api/auth tests/load/auth-login.js
```

Variables: `BASE_URL`, `USERS` (5000), `RATE` (5000 por minuto), `NORMAL_RATE` (600), `DURATION` (`1m`),
`LOAD_PASSWORD`. Para una prueba rápida del escenario: `-e RATE=300 -e NORMAL_RATE=60 -e DURATION=20s`.

Qué mirar además de los umbrales:

- `login_busy_503`: respuestas `SERVICE_BUSY`. La cola de argon2 (`ARGON2_MAX_CONCURRENCY` /
  `ARGON2_MAX_QUEUE`) protege al servicio rechazando en vez de colgarse; si aparecen, hay que
  **escalar réplicas** (todos los servicios son sin estado) o subir CPU, no subir la cola sin más.
- `login_locked_429`: no debería aparecer; el escenario no genera fallos de credenciales.
- argon2 es el cuello de botella real (CPU): 5 000 hashes por minuto ≈ 83 por segundo. Dimensiona las
  réplicas con la medición de una réplica, no con la de un portátil de desarrollo.

## Medición de referencia (portátil de desarrollo)

Una sola réplica de auth en contenedor (4 núcleos compartidos con k6, argon2 con
`ARGON2_MAX_CONCURRENCY=4`), detrás de nginx y PgBouncer:

| Escenario                             | Resultado                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| SC-002, 60 inicios por minuto         | p95 = 92 ms (umbral 1 s): **cumple**                                                                   |
| Pico reducido, 300 por minuto         | p95 = 88 ms, 0 % de errores: **cumple**                                                                |
| Pico completo, 5 000 por minuto, 20 s | sostiene ~38 inicios/s; p95 = 3,8 s y 18 % de `503 SERVICE_BUSY`: **no cumple SC-003 con una réplica** |

Lectura: 5 000 por minuto son ~83 por segundo, más del doble de lo que sostiene una réplica de este
tamaño. El servicio **no colapsa**: la cola acotada de argon2 rechaza con 503 y `Retry-After` en lugar de
acumular peticiones. Para cumplir SC-003 hacen falta al menos 3 réplicas de este tamaño (o más CPU por
réplica) detrás del gateway; hay que repetir la medición en el entorno de despliegue.

> **Alcance de la verificación**: el escenario y el sembrado quedaron probados de punta a punta, y la
> medición anterior es de una réplica. El cumplimiento de SC-003 con varias réplicas está **pendiente de
> medir** en el entorno real.

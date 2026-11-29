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

## catalog: lectura pública del catálogo (`catalog-read.js`)

Mide la parte más consultada de la plataforma (SC-001, SC-002) y la tasa de aciertos de la caché:

| Escenario / métrica                                  | Qué mide                                                                       | Umbral                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------- |
| `warmup`                                             | recorre una vez todos los cursos y listados para calentar la caché (no cuenta) | —                           |
| `normal` (300 peticiones/s, 60 s)                    | SC-001: p95 de lectura                                                         | p95 < 1 s, < 1 % de errores |
| `peak` (rampa a 5 000 visitantes y 60 s sostenidos)  | SC-002: miles de visitantes a la vez                                           | p95 < 2 s, < 1 % de errores |
| `cache_hit_rate`                                     | proporción de respuestas con `X-Cache: HIT` (caché Redis del origen)           | > 95 % en `normal` y `peak` |
| `edge_cacheable`                                     | respuestas con `Cache-Control` público y `s-maxage` (cacheables en el borde)   | > 99 %                      |
| `auth_probe` (2 inicios de sesión/s durante el pico) | SC-003: el pico del catálogo no degrada el login                               | p95 < 1 s                   |

```bash
# 1. Infraestructura, auth y catalog (ver specs/002-catalogo-cursos/quickstart.md)
# 2. Datos de prueba (solo entornos de prueba)
ALLOW_LOAD_SEED=true DIRECT_URL=postgresql://eis:***@localhost:5432/eis node services/catalog/scripts/seed-load-courses.mjs 5000
DIRECT_URL=postgresql://eis:***@localhost:5432/eis node services/auth/scripts/seed-load-users.mjs 50
# 3. Ejecutar
k6 run -e BASE_URL=http://localhost:8080/api/catalog tests/load/catalog-read.js
```

Variables: `BASE_URL`, `AUTH_URL`, `PEAK_VUS` (5000), `HOLD` (60s), `NORMAL_RATE` (300),
`NORMAL_DURATION` (60s), `WARMUP_DURATION` (20s), `AUTH_RATE` (2), `LOAD_PASSWORD`. Para una prueba
rápida: `-e WARMUP_DURATION=10s -e NORMAL_DURATION=10s -e HOLD=10s -e PEAK_VUS=100`.

### Medición de referencia: catálogo

Entorno (2026-11-27): portátil con Intel Core i7-11370H (4 CPU visibles en WSL 2), 5,9 GB de RAM,
Docker Desktop, **k6 en la misma máquina** (le quita CPU al sistema medido). Una réplica de cada pieza:
catalog, auth, nginx, PgBouncer (modo transacción), PostgreSQL 16 y Redis 7. Base de datos: 5 001 cursos
publicados con temario y 10 033 reseñas. Redis vacío al empezar; caché con TTL de 240–300 s.

| Métrica                                       | Resultado                                       | Umbral |
| --------------------------------------------- | ----------------------------------------------- | ------ |
| Tasa de aciertos de caché, `normal`           | **100 %** (18 001 de 18 001)                    | > 95 % |
| Tasa de aciertos de caché, `peak`             | **100 %** (193 813 de 193 813)                  | > 95 % |
| Tasa de aciertos total (con el calentamiento) | 99,76 % (629 fallos, todos al calentar)         | —      |
| p95 `normal` (300 peticiones/s)               | **2,4 ms** (mediana 1,2 ms)                     | < 1 s  |
| p95 `peak` (5 005 visitantes virtuales)       | **213 ms** (mediana 22 ms, máximo 5,4 s)        | < 2 s  |
| Tasa de errores `normal` / `peak`             | **0 %** / **0 %**                               | < 1 %  |
| Respuestas cacheables en el borde             | 100 %                                           | > 99 % |
| `auth_probe`: p95 del login durante el pico   | **135 ms**, 121 de 121 inicios correctos        | < 1 s  |
| Total                                         | 267 489 peticiones, 1 346 peticiones/s de media | —      |

Todos los umbrales se cumplen. Lectura y límites de esta medición:

- Es con la **caché caliente** y con una distribución en la que pocos cursos concentran las visitas
  (como al abrir la inscripción de uno popular): el 100 % es el techo, no una promesa. El único origen de
  fallos de caché es el calentamiento (629 claves distintas); con el tráfico real habrá algunos más cuando
  caduquen entradas (TTL ≤ 5 min) o se invaliden por una publicación.
- Es una sola réplica de catalog y un solo equipo que también ejecuta k6: en el entorno de despliegue hay
  que repetirla con varias réplicas y con el borde (Cloudflare) delante.
- Sin la caché, la lectura contra la base de datos tarda ≤ 10 ms con 5 000 cursos (`research.md` R-04),
  de modo que el origen sostiene un pico aunque la caché estuviera fría; la caché evita que lo haga
  miles de veces por segundo.

### Hallazgo: el gateway era el cuello de botella

La primera ejecución a 5 000 visitantes **falló** (23 290 respuestas `502`, 21 % de las peticiones; p95 del
pico 26,9 s) aunque catalog estaba al 21 % de CPU. La causa, en los registros de nginx:
`connect() to catalog:3002 failed (99: Address not available)`. `proxy_params.conf` enviaba
`Connection: upgrade` en todas las rutas (necesario solo para el WebSocket del web), lo que impide las
conexiones persistentes: nginx abría una conexión TCP al servicio **por petición** y agotaba los
puertos efímeros; además `worker_connections` estaba en 1 024. Se corrigió en `infra/nginx/`:

- `proxy_params_api.conf` (sin `upgrade`, con `Connection: ""`) para las rutas de `auth` y `catalog`,
  con `upstream … { keepalive }` (en `apps.conf` con `resolve`, para seguir arrancando aunque el servicio
  no exista) y `nginx.conf` con `worker_connections 8192`.
- `X-Forwarded-For` y `X-Real-IP` siguen **sobrescritos** con la IP de la conexión (ver
  `infra/README.md`, "IP real del cliente").

## purchase: compras idempotentes (`purchase.js`)

Valida SC-001 (un intento nunca cobra dos veces) y SC-005 (p95 < 1 s sin contar la pasarela real).
Usa la pasarela falsa (`PAYMENT_GATEWAY=fake`) y un límite de tasa alto (`PURCHASE_RATE_LIMIT=100000`).

```bash
DIRECT_URL=postgresql://eis:***@localhost:5432/eis node services/auth/scripts/seed-load-users.mjs 500
ALLOW_LOAD_SEED=true DIRECT_URL=postgresql://eis:***@localhost:5432/eis node services/catalog/scripts/seed-load-courses.mjs 500
k6 run -e BASE_URL=http://localhost:8080/api/purchase tests/load/purchase.js
```

Variables: `BASE_URL`, `AUTH_URL`, `USERS` (500), `RATE` (100 por segundo), `DURATION` (`60s`),
`LOAD_PASSWORD`. Umbrales: p95 < 1 s, `double_charge` = 0, `replay_ok` > 99 %, sin 5xx.

## progress: latidos de reproducción (`progress-heartbeat.js`)

Mide SC-001 de la spec 004: con 3 000 estudiantes enviando un latido cada 15 s (≈ 200 por segundo) el
95 % responde en menos de 100 ms y sin errores 5xx. El latido solo escribe en Redis; el volcado a
PostgreSQL ocurre cada 30 s (ADR-018). Requiere cuentas inscritas en el curso y las variables
`COURSE_ID` y `LESSON_ID` (ver el encabezado del script).

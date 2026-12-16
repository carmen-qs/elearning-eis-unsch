# Prueba de carga en AWS (spec 016, versión ligera)

[`carga.js`](carga.js) simula alta concurrencia con k6: el 65 % de los usuarios virtuales mira una clase (un latido cada
15 s) y el 35 % recorre el catálogo y el detalle de cursos, mientras otras cuentas inician sesión.

| Medida                        | Umbral                                      |
| ----------------------------- | ------------------------------------------- |
| Lecturas (catálogo y detalle) | p95 < 300 ms                                |
| Latidos de progreso           | p95 < 500 ms                                |
| Inicio de sesión              | p95 < 1 s                                   |
| Errores                       | < 1 % (la prueba se detiene si pasa de 5 %) |

El tiempo incluye la red entre quien ejecuta k6, Cloudflare y AWS. Los umbrales de login y latidos vienen de
`tests/load` y de la propuesta (RNF-03).

## Valores propuestos

1 000 usuarios virtuales durante 10 minutos: 4 de subida, 5 sostenidos y 1 de bajada. Equivale a unas 80 peticiones por
segundo. Se cambian con `VUS`, `SUBIDA`, `SOSTENIDO`, `BAJADA`, `LOGINS_POR_SEGUNDO` y `CUENTAS_LOGIN`.

## Datos necesarios

- Cursos publicados, y un curso con una clase de 10 minutos o más (`COURSE_ID` y `LESSON_ID`).
- Cuentas `load0@load.test`… con la contraseña `LOAD_PASSWORD`: 650 alumnos inscritos en ese curso y 200 más solo para
  el inicio de sesión.

En local, `services/auth/scripts/seed-load-users.mjs` y `services/catalog/scripts/seed-load-courses.mjs` crean cuentas y
cursos. **Falta** un script que las inscriba y que borre todo al terminar; es necesario antes de probar en AWS.

## Ejecutar

```bash
k6 run -e BASE_URL=http://localhost:8080 -e LOAD_PASSWORD=... -e COURSE_ID=... -e LESSON_ID=... infra/aws/load/carga.js
```

Contra AWS, cambia antes a `elearning.sh nivel carga` (tiene costo), agrega `-e CONFIRMO_PRODUCCION=si` y vuelve a
`nivel normal` al terminar. Antes de cargar, el script comprueba los datos con una sola cuenta y se detiene si algo falla.

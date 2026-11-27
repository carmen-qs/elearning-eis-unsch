# Contratos del módulo de catálogo

| Contrato                  | Dónde está                                                                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| API HTTP                  | [`services/catalog/openapi.yaml`](../../../services/catalog/openapi.yaml) (se sirve en `/api/catalog`)                                    |
| Claves de Redis y eventos | [`redis-and-events.md`](redis-and-events.md)                                                                                              |
| Claims del JWT y JWKS     | los define `auth`: [`specs/001-modulo-autenticacion/contracts/token-claims.md`](../../001-modulo-autenticacion/contracts/token-claims.md) |

Principio V: el `openapi.yaml` se entrega con este plan y precede al código. Una prueba de
integración (`tests/integration/openapi-contract.test.ts`, mismo patrón que `auth`) valida con Ajv
que cada respuesta real cumple el esquema documentado y que cada ruta de Express está en el contrato.

## Resumen de rutas (prefijo `/api/catalog`)

| Grupo     | Ruta                                                                                                                                                                   | Rol                 | Caché pública            |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------ |
| Público   | `GET /courses`, `GET /courses/{slug}`, `GET /courses/{slug}/reviews`, `GET /categories`                                                                                | ninguno             | Redis + borde            |
| Reseñas   | `POST /courses/{slug}/reviews`, `GET`/`PATCH /courses/{slug}/reviews/me`                                                                                               | estudiante inscrito | no (`private, no-store`) |
| Docente   | `GET`/`POST /teacher/courses`, `GET`/`PATCH /teacher/courses/{id}`, `PUT .../syllabus`, `POST .../submit`, `POST .../withdraw`                                         | docente dueño       | no                       |
| Dirección | `GET /director/submissions`, `GET /director/courses/{id}`, `POST /director/submissions/{id}/approve\|reject`, `POST`/`PUT /categories`, `PUT /reviews/{id}/visibility` | Dirección           | no                       |

## Cabeceras de caché

| Respuesta                              | `Cache-Control`                                                              | Otras                                                |
| -------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------- |
| Público 200                            | `public, max-age=30, s-maxage=60, stale-while-revalidate=120` (configurable) | `X-Cache`; `Cache-Tag` solo con `CDN_PURGE_MODE=tag` |
| Público 404                            | `public, max-age=0, s-maxage=15`                                             | `X-Cache`                                            |
| Público 400/5xx                        | `no-store`                                                                   |                                                      |
| Todo lo autenticado (cualquier estado) | `private, no-store`                                                          | `Vary: Authorization`                                |

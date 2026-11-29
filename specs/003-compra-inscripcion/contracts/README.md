# Contratos de purchase

El contrato HTTP está en [`services/purchase/openapi.yaml`](../../../services/purchase/openapi.yaml)
(fuente de verdad) y se valida con una prueba Ajv. Eventos y claves: [redis-and-events.md](redis-and-events.md).

| Ruta                                                             | Rol                   | Notas                                                  |
| ---------------------------------------------------------------- | --------------------- | ------------------------------------------------------ |
| `POST /purchases`                                                | estudiante verificado | `Idempotency-Key` obligatoria; 201/200/202/402/409/429 |
| `POST /purchases/quote`                                          | estudiante            | cotiza con cupón sin consumirlo                        |
| `GET /purchases/me`, `GET /purchases/{id}`                       | estudiante            | historial paginado y estado                            |
| `POST /enrollments/free`                                         | estudiante verificado | dentro de la ventana                                   |
| `GET /enrollments/me`, `GET /enrollments/me/{courseId}/access`   | estudiante            | acceso propio                                          |
| `POST /coupons`, `GET /coupons`, `POST /coupons/{id}/deactivate` | Dirección             | auditado                                               |
| `POST /webhooks/payment`                                         | pasarela              | autenticado por firma; sin JWT                         |

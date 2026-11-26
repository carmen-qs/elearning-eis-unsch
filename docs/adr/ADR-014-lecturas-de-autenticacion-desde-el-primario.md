# ADR-014: Las lecturas de autenticación van al primario

- **Estado**: Aceptada
- **Fecha**: 2026-11-26
- **Relacionada con**: constitución (principio VI), [ADR-013](ADR-013-revocacion-inmediata-de-sesiones.md),
  revisión de código (hallazgo 5), [plan](../../specs/001-modulo-autenticacion/plan.md) y
  research R-16

## Contexto

El principio VI pide "lecturas desde réplica y caché, escrituras al primario". `PrismaUserRepository`
leía cuentas con el cliente de lectura, que apunta a la réplica cuando existe `DATABASE_REPLICA_URL`.

Una réplica tiene retraso de replicación. En el módulo de autenticación eso afecta a decisiones de
seguridad, no solo a la frescura de los datos:

- **Cambio de contraseña (US4)**: justo después de restablecerla, una réplica retrasada seguiría
  devolviendo el hash anterior, así que el login aceptaría la contraseña vieja.
- **Verificación de correo y cambio de rol**: la réplica daría `ev` o `role` desactualizados al
  emitir tokens.
- **Registro**: la comprobación de correo duplicado podría no ver una cuenta recién creada
  (la restricción única de la base de datos lo corrige, pero tarde y con un error más caro).
- **Seed de la Dirección** (`hasDirector`): con retraso podría crear una segunda cuenta Dirección.

## Decisión

1. **Toda consulta de `UserRepository`** (`findByEmail`, `findById`, `hasDirector`) usa el cliente
   de **escritura (primario)**. Los tokens de correo ya iban al primario (research R-16).
2. Las lecturas que **no** deciden accesos siguen usando el cliente de lectura (réplica con respaldo
   al primario): el historial de sesiones (`findOpenByUser`, `listByUser`) y, en US7, la consulta de
   eventos de seguridad.
3. Se acepta como excepción documentada al principio VI: en autenticación, la corrección pesa más que
   descargar el primario.

## Alternativas consideradas

| Alternativa                                                                     | Motivo de descarte                                                              |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Leer cuentas de la réplica y reintentar en el primario si falla                 | No detecta una contraseña vieja que aún "coincide"                              |
| Replicación síncrona                                                            | Encarece y acopla la disponibilidad del primario a la réplica                   |
| Caché de credenciales en Redis                                                  | Guardar hashes de contraseña fuera de PostgreSQL amplía la superficie de ataque |
| Marcar en Redis "cuenta modificada hace poco" y leer del primario solo entonces | Más piezas y estados que mantener; no cumple el principio X (simplicidad)       |

## Consecuencias

**Positivas**

- Tras restablecer la contraseña, el siguiente login ve el hash nuevo de inmediato.
- Los tokens emitidos reflejan siempre el rol y la verificación actuales.

**Negativas**

- Cada login hace una lectura indexada en el primario (por `users.email`). Es una consulta por clave
  única; PgBouncer en modo transacción limita el costo de conexiones. La carga de hash (argon2) es el
  cuello de botella real, no esta lectura.
- La réplica se aprovecha menos en este servicio. Si el volumen lo exige, la salida es escalar el
  primario o cachear datos **no** sensibles, no volver a leer credenciales de la réplica.

## Verificación

- Prueba unitaria: los tres métodos de lectura de `PrismaUserRepository` llaman solo al cliente de
  escritura.
- Prueba de integración con una réplica vacía (desfasada a propósito): registro, login, cambio de
  contraseña y nuevo login funcionan, y la contraseña anterior deja de servir.

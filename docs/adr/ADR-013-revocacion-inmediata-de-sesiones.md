# ADR-013: Revocación inmediata de sesiones

- **Estado**: Aceptada
- **Fecha**: 2026-11-26
- **Relacionada con**: [spec del módulo de autenticación](../../specs/001-modulo-autenticacion/spec.md)
  (SC-008), [plan](../../specs/001-modulo-autenticacion/plan.md), research R-03

## Contexto

El módulo de autenticación emite JWT de acceso de 15 minutos firmados con RS256. Los demás
servicios los validan con la clave pública (JWKS) sin llamar a `auth`, como exige la
arquitectura sin estado.

Con solo la validación de firma, una sesión cerrada (cierre de sesión, expulsión por el límite
de 2 sesiones, cambio de contraseña o detección de robo del refresh token) seguiría aceptada
hasta 15 minutos. Esto contradice SC-008, que exige que una sesión cerrada deje de ser aceptada
en menos de 5 segundos, y debilita el límite anticuentas compartidas.

## Decisión

1. Cada JWT de acceso incluye el claim `sid` (id de sesión).
2. La sesión activa existe en Redis en la clave `auth:session:{sub}:{sid}`. Al cerrarse por
   cualquier motivo, esa clave se elimina de forma atómica.
3. El `auth-guard` de `@eis/shared`, usado por todos los servicios, valida firma, `iss`, `aud` y
   `exp` con JWKS y además ejecuta `EXISTS auth:session:{sub}:{sid}`. Si la clave no existe,
   responde 401.
4. **Si Redis no está disponible, el `auth-guard` rechaza la petición** (falla cerrado) con
   503 `SERVICE_UNAVAILABLE` y `Retry-After`, en lugar de aceptar el token solo por su firma.
   Las rutas públicas y `GET /health` no pasan por el guard.

## Alternativas consideradas

| Alternativa                                   | Motivo de descarte                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------------------- |
| Validar solo la firma                         | Sesiones cerradas válidas hasta 15 min; incumple SC-008                                |
| Acortar el JWT (por ejemplo, 1 min)           | Multiplica los refrescos y la carga en `auth`; la ventana sigue sin ser inferior a 5 s |
| Lista de tokens revocados                     | Crece sin límite y exige consultar igualmente un almacén compartido                    |
| Cada servicio llama a `auth` en cada petición | Acopla servicios, añade latencia y convierte a `auth` en cuello de botella             |
| Fallar abierto si Redis cae                   | Permitiría usar sesiones cerradas o robadas durante la caída                           |

## Consecuencias

**Positivas**

- La revocación es efectiva en milisegundos en todo el sistema.
- La comprobación es una lectura O(1) en Redis, sin llamadas a `auth`.
- Reutiliza el Redis que ya forma parte de la infraestructura (principio X).

**Negativas y riesgos**

- Redis pasa a ser una dependencia crítica de **todas** las peticiones autenticadas: si no está
  disponible, esas peticiones se rechazan aunque el JWT sea válido. Es una decisión consciente
  que prioriza la seguridad sobre la disponibilidad.
- Cada servicio necesita acceso de lectura al Redis de sesiones.
- Exige operar Redis con alta disponibilidad cuando haya tráfico real, y supervisar su estado
  y latencia.
- Si Redis pierde datos (por ejemplo, un reinicio sin persistencia), todas las sesiones activas
  se pierden y los usuarios deben iniciar sesión de nuevo. Se acepta; el historial queda en
  PostgreSQL.
- Los claims `role` y `ev` del token pueden estar desactualizados hasta 15 minutos; se
  resuelven con un refresh del cliente (ver R-12), no con esta decisión.

## Verificación

- Prueba de integración: tras cerrar sesión, el mismo access token recibe 401 en menos de 5 s.
- Prueba de integración: con Redis detenido, una ruta protegida responde 503 y no 200.

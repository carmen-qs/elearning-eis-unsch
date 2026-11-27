# Research: Módulo de Autenticación

Las decisiones de base las aprobó el usuario. Aquí se registran su justificación, las
alternativas y los ajustes necesarios. No quedan incógnitas pendientes.

## R-01 Contraseñas: argon2id

- **Decisión**: `argon2` con argon2id, parámetros OWASP mínimos (m=19 MiB, t=2, p=1), ajustables
  por variable de entorno. Mínimo de 10 caracteres.
- **Rationale**: cumple el principio VII. Costo ≈ 20–40 ms por verificación; a 85 inicios/s se
  necesitan unos 3–4 núcleos, que se obtienen escalando instancias. Se sube `UV_THREADPOOL_SIZE`
  para no bloquear el bucle de eventos.
- **Alternativas**: bcrypt (menos resistente a GPU), scrypt (menos soporte), parámetros
  mayores (más seguros pero encarecen la carga pico).

## R-02 Tokens: JWT RS256 + refresh rotatorio

- **Decisión**: acceso de 15 min en RS256 con `kid`; refresh de 7 días en cookie `httpOnly`,
  `Secure`, `SameSite=Strict`, `Path=/api/auth`. El refresh es opaco (32 bytes aleatorios) y se
  guarda como hash SHA-256 en la sesión; cada uso lo rota. Reutilizar un refresh ya rotado
  cierra la sesión (detección de robo). Vigencia absoluta máxima de 30 días.
- **JWKS**: `GET /.well-known/jwks.json` (vía gateway `/api/auth/.well-known/jwks.json`) con
  caché HTTP. La clave privada llega por variable de entorno; se admiten dos claves para rotar.
- **Rationale**: RS256 permite a otros servicios validar sin secreto compartido.
- **Alternativas**: HS256 (comparte secreto), sesiones opacas puras (cada servicio consultaría
  a `auth` en cada petición).

## R-03 Revocación inmediata (derivada de SC-008)

- **Problema**: validar solo la firma deja una sesión cerrada (logout, límite de 2, cambio de
  contraseña) aceptada hasta 15 min.
- **Decisión**: el JWT incluye `sid`. `@eis/shared` aporta `auth-guard`, que valida la firma con
  JWKS y comprueba con un `EXISTS` en Redis que `auth:session:{sub}:{sid}` siga vivo. Es una
  lectura O(1) sin llamar a `auth`.
- **Alternativas**: acortar el JWT (más refrescos), lista de revocados (crece sin límite),
  llamada a `auth` (acopla y no escala).
- **Riesgo**: si Redis cae, los servicios no pueden verificar; se decide fallar cerrado.

## R-04 Límite de 2 sesiones atómico

- **Decisión**: sorted set `auth:sessions:{uid}` (puntaje = fecha de creación) y script Lua que,
  en una sola operación, agrega la nueva sesión, expulsa y borra las más antiguas hasta quedar
  en 2 y devuelve las expulsadas. Claves con hash tag `{uid}` para ser compatibles con Redis
  Cluster.
- **Rationale**: elimina condiciones de carrera entre inicios simultáneos (FR-010, SC-004).
- **Alternativas**: transacciones `WATCH` (reintentos), bloqueo distribuido (más piezas).

## R-05 Fuerza bruta

- **Decisión**: contadores de ventana fija (60 s) por IP y por cuenta; al llegar a 5 se crea una
  clave de bloqueo de 15 min. La cuenta se identifica por el hash del correo normalizado, de
  modo que cuentas inexistentes se comportan igual y no se revela su existencia. Un inicio
  correcto reinicia el contador de la cuenta, no el de la IP. La verificación del bloqueo se
  hace antes de consultar la base de datos ni calcular argon2.
- **Alternativas**: ventana deslizante (más complejo, sin beneficio claro).
- **Riesgo asumido**: un atacante puede bloquear una cuenta ajena; se mitiga porque dura 15 min
  y la víctima puede restablecer su contraseña (spec, casos límite).

## R-06 Detección de acceso sospechoso

- **Decisión**: `geoip-lite` resuelve país por IP al crear la sesión. Se marca sospechosa si
  otra sesión activa de la cuenta tiene un país distinto y se creó dentro de una ventana de 1 h
  (configurable). Ambas sesiones se marcan y se registra el evento; no se bloquea.
- **Rationale**: sin costo ni llamadas de red. IP privadas o desconocidas no generan marca.
- **Alternativas**: servicio GeoIP externo (costo y latencia), distancia física (requiere
  coordenadas fiables).
- **Nota**: la base de `geoip-lite` se actualiza con la dependencia; la precisión es
  aproximada y se acepta.

## R-07 Tokens de correo

- **Decisión**: 32 bytes aleatorios codificados en base64url; se guarda su SHA-256, el tipo, la
  expiración (24 h verificación, 1 h recuperación) y `used_at`. Un solo uso, consumido en una
  transacción. Al emitir uno nuevo del mismo tipo se invalidan los anteriores.
- **Alternativas**: JWT firmado (no revocable ni de un solo uso).

## R-08 Historial de sesiones en PostgreSQL

- **Decisión**: Redis es la fuente de verdad de la sesión activa; PostgreSQL registra cada
  sesión (dispositivo, IP, país, inicio, fin, motivo, marca de sospecha) para FR-011 y FR-022.
- **Alternativas**: solo Redis (no durable ni consultable a futuro).

## R-09 Correo: puerto EmailSender

- **Decisión**: el adaptador `RedisStreamEmailSender` agrega eventos al stream
  `notifications:email` (con `MAXLEN ~ 10000`); `notification-worker` los consumirá más
  adelante. Adaptador `FakeEmailSender` guarda los mensajes en memoria para pruebas. El evento
  incluye el enlace con el token, por lo que **no se registra en logs**.
- **Rationale**: desacopla el envío y evita que un fallo de correo bloquee el registro (spec,
  casos límite).

## R-10 Prisma con PgBouncer

- **Decisión**: la aplicación usa `DATABASE_URL` por PgBouncer (modo transacción, sin
  sentencias preparadas por sesión). Las migraciones usan `DIRECT_URL` (conexión directa a
  Postgres). Esquema `auth` con `@@schema("auth")`. Réplica opcional con
  `DATABASE_REPLICA_URL`.
- **Verificado (T092, 2026-11-26)** con Prisma **7.10.1** (la instalada) y PgBouncer **1.26.1**
  (`edoburu/pgbouncer:latest`):
  - Prisma 7 usa un _driver adapter_: `new PrismaClient({ adapter: new PrismaPg({ connectionString }) })`
    (`src/infrastructure/prisma/client.ts`). La URL de conexión sale del código, no del esquema.
  - PgBouncer debe estar en **modo transacción** ("For Prisma Client to work reliably, PgBouncer must
    run in Transaction mode"). Con PgBouncer **≥ 1.21** la documentación recomienda **no** añadir
    `?pgbouncer=true`; ese parámetro es solo para versiones anteriores. Nuestra `DATABASE_URL` no lo
    lleva. Prisma usa sentencias preparadas: con PgBouncer ≥ 1.21 funcionan con `max_prepared_statements` > 0
    (valor por defecto de la imagen); con versiones anteriores `pgbouncer=true` las desactiva.
  - **Migraciones**: el motor de esquema usa una sola conexión y no soporta PgBouncer (error
    `prepared statement "s0" already exists`). Se configura una conexión directa en `prisma.config.ts`
    (`datasource.url = DIRECT_URL`), mientras el cliente usa la URL de PgBouncer. Es lo que ya hacíamos.
  - Sin cambios necesarios en `schema.prisma` ni en `client.ts`.
  - **Prueba real**: `pnpm --filter @eis/auth test:integration:pgbouncer` levanta Postgres y PgBouncer
    (modo transacción, pool de 5 conexiones, para obligar a multiplexar) con Testcontainers: las
    migraciones van por conexión directa y la aplicación por PgBouncer. Resultado: **151/151 pruebas de
    integración en verde**, incluidas las transacciones interactivas (`role_changes`), las lecturas
    tras escrituras y los 60 inicios concurrentes.
  - **Hallazgo de infraestructura corregido**: la imagen de PgBouncer escucha en **5432** por defecto
    (`LISTEN_PORT`), pero `infra/docker-compose.yml` publicaba y usaba **6432**; los servicios no habrían
    podido conectarse. Se fijó `LISTEN_PORT: '6432'` en el compose y en el arnés.
  - Fuentes consultadas: [Configure Prisma Client with PgBouncer (Prisma ORM v7)](https://www.prisma.io/docs/orm/v7/prisma-client/setup-and-configuration/databases-connections/pgbouncer),
    [Connection pool (v7)](https://www.prisma.io/docs/orm/v7/prisma-client/setup-and-configuration/databases-connections/connection-pool),
    [PostgreSQL con Prisma ORM (v7)](https://www.prisma.io/docs/orm/overview/databases/postgresql).
- **Alternativas**: Drizzle o Kysely (el usuario eligió Prisma).

## R-11 Seed de la primera cuenta Dirección

- **Decisión**: al arrancar, si no existe ninguna cuenta Dirección y están definidas
  `SEED_DIRECTOR_NAME`, `SEED_DIRECTOR_EMAIL` y `SEED_DIRECTOR_PASSWORD`, se crea con el correo
  ya verificado. Es idempotente. Si faltan, se registra una advertencia. La contraseña no se
  registra en logs.

## R-12 Rol verificado en el token

- **Decisión**: el JWT lleva `role` y `ev` (correo verificado). Tras verificar el correo o
  cambiar el rol, el cliente debe refrescar para recibir los nuevos valores; los servicios de
  compra deben exigir `ev=true`.

## R-13 Pruebas

- **Decisión**: Vitest con umbrales de cobertura del 70 % solo sobre `src/domain` y
  `src/application`; Supertest contra la app real con Testcontainers (PostgreSQL con
  migraciones aplicadas y Redis). Adaptadores falsos en las unitarias. La carga se medirá luego
  en `tests/load` contra SC-003.

## R-14 Conciliación de sesiones expiradas

- **Decisión**: cuando una sesión caduca por TTL en Redis, su fila de historial queda abierta.
  El caso de uso `reconcile-expired-sessions(userId)` cierra con `end_reason = expired` y
  `ended_at = now` toda fila abierta del usuario cuya clave `auth:session:{uid}:{sid}` ya no
  exista. Se ejecuta al iniciar sesión y al listar sesiones (FR-022).
- **Rationale**: sin jobs ni estado nuevo, y mantiene el invariante del modelo de datos.

## R-15 Protección ante sobrecarga

- **Decisión**: el hash argon2 pasa por una cola de concurrencia acotada (`ARGON2_MAX_CONCURRENCY`
  y `ARGON2_MAX_QUEUE`). Si la cola se llena, `POST /login` responde 503 `SERVICE_BUSY` con
  `Retry-After` y mensaje en español, en vez de degradar a todos.
- **Rationale**: cumple el caso límite de la spec (pico por encima de la capacidad) y protege el
  bucle de eventos.

## R-16 Lecturas por réplica

- **Decisión**: los repositorios de Prisma usan el cliente de lectura (`DATABASE_REPLICA_URL`) para
  consultas de solo lectura y el primario si la variable no existe. Las lecturas que dependen de
  una escritura reciente (por ejemplo, el token tras crearse) y las que ocurren dentro de una
  transacción usan siempre el primario, para evitar el retraso de replicación.

## R-17 Eventos de seguridad consultables

- **Decisión**: `GET /security-events` (solo Dirección) con paginación por cursor y filtros
  `userId`, `type`, `from` y `to`. Se apoya en los índices de `security_events`.

## R-18 Ventana de gracia en la rotación del refresh (revisión de código, hallazgo 9)

- **Decisión**: si se presenta el refresh anterior dentro de los 10 s siguientes a su rotación
  (`rotatedAt`), se responde con un nuevo token de acceso sin rotar ni cerrar la sesión. Pasado ese
  tiempo, sigue siendo robo y se cierra la sesión.
- **Rationale**: varias pestañas del mismo navegador comparten la cookie y pueden refrescar a la vez.
  La cookie nueva ya viaja en la respuesta de la primera, por eso la segunda no necesita `Set-Cookie`.
- **Riesgo aceptado**: quien robe el token anterior dispone de 10 s para obtener un token de acceso
  (15 min); no obtiene un refresh nuevo.

## R-19 IP del cliente (revisión de código, hallazgos 1 y 2)

- **Decisión**: nginx sobrescribe `X-Forwarded-For`/`X-Real-IP`; los servicios confían solo en
  `TRUSTED_PROXY_HOPS` saltos y validan la IP con `net.isIP`. Detalle en `infra/README.md`.

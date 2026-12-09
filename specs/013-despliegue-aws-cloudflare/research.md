# Research: Despliegue en AWS y Cloudflare (spec 013)

Fecha: 2026-12-09. Precios on-demand de us-east-1 consultados con la AWS Pricing API (perfil `elearning`) el
2026-12-09: Fargate (vCPU 0,04048/h, GB 0,004445/h), RDS t4g.micro (0,016/h), gp3 (0,115/GB-mes), ElastiCache
t4g.micro (0,016/h), ALB (0,0225/h + 0,008/LCU-h), IPv4 pública (0,005/h), CloudWatch Logs (0,50/GB ingerido), zona
de Route 53 (0,50/mes). ECR (0,10/GB-mes) y Cloud Map (0,10/recurso-mes) de sus páginas públicas. US$ sin impuestos.

Hallazgos del entorno (verificados, sin mostrar secretos):

- Cuenta AWS compartida con kawsay; `elearning-deployer` tiene `AdministratorAccess`. Solo hay la VPC por defecto.
- No existe proveedor OIDC de GitHub en la cuenta (se crea en esta spec).
- SES en **sandbox**: 200 correos/24 h, sin identidades verificadas.
- Zona `kawsayyuyay.site`: registros de kawsay en `@` y `www` (con proxy), validaciones ACM de kawsay, MX y SPF de
  reenvío de Namecheap. **Ningún registro bajo `elearning.`**; no hay DMARC. El token DNS no puede leer ni cambiar
  ajustes de zona (SSL, reglas): confirmado (error 9109), como se esperaba.
- Terraform **no está instalado** en WSL.
- El repo de GitHub es **privado** (Actions consume minutos del plan gratuito: 2000/mes).
- Prisma CLI es `devDependency` en todos los servicios: las imágenes de ejecución no pueden migrar.
- El servicio de certificados ya guarda el PDF en PostgreSQL (`PDF_STORAGE=database`).
- El webhook de compras ya usa `express.raw` por ruta, antes del `express.json` global (punto de inserción claro).
- El notification-worker solo tiene adaptadores `smtp` y `fake`.

---

## R1. Cómputo: ECS Fargate x86 en subredes públicas, sin NAT

- **Decisión**: ECS Fargate (Linux/x86_64) en 2 subredes públicas de una VPC propia (`10.40.0.0/16`), con IP
  pública por tarea; los grupos de seguridad solo aceptan tráfico del ALB y entre tareas. Sin NAT Gateway.
- **Por qué**: la propuesta (3.7.4) ya prevé subredes públicas. Un NAT Gateway cuesta US$ 0,045/h (≈ US$ 1,08/día)
  más el tráfico, y los servicios necesitan salir a Internet (Groq, Culqi, Cloudflare Stream, SES, ECR). Con IP
  pública cada tarea cuesta US$ 0,005/h de IPv4, que es menos que el NAT con hasta ~9 tareas, y desaparece al apagar.
- **Alternativas**: subredes privadas + NAT (más caro, también encendido apagado si no se borra); VPC endpoints de
  interfaz (US$ 0,01/h cada uno por zona, y aun así se necesitaría NAT para Groq/Culqi); Graviton/ARM (20 % más
  barato, pero exige construir imágenes multi-arquitectura en QEMU o runners ARM de pago en un repo privado; se
  descarta por simplicidad, principio X).

## R2. Descubrimiento de servicios: Cloud Map (DNS privado)

- **Decisión**: espacio de nombres DNS privado `elearning.internal` con ECS Service Discovery; el gateway resuelve
  `auth.elearning.internal:3001`, etc., con `resolver 169.254.169.253` (DNS de la VPC) y `resolve` en los upstream,
  igual que hoy con el DNS de Docker. PgBouncer es `pgbouncer.elearning.internal:6432`.
- **Por qué**: cambia solo el nombre de host respecto a `infra/nginx/apps.conf`; Service Connect añade un proxy
  lateral por tarea (más memoria) y no lo necesitamos.
- **Costo**: zona privada US$ 0,50/mes + ~US$ 0,10/mes por instancia registrada (solo mientras corre).

## R3. Entrada: Cloudflare (proxy) → ALB (HTTPS, ACM) → web o gateway

- **Decisión**: registro `elearning` CNAME con proxy hacia el DNS del ALB. El ALB tiene un certificado público de
  ACM para `elearning.kawsayyuyay.site` (validación DNS con un CNAME sin proxy creado por Terraform en Cloudflare),
  así que **SSL Full (strict)** funciona. El ALB tiene **un solo** target group: el gateway nginx, que ya enruta
  `/api/<servicio>` a los servicios y `/` a la web (como en `infra/nginx/apps.conf`). Regla del listener 443:
  `Host = elearning.kawsayyuyay.site` → gateway; cualquier otro host → 404 fijo. Listener 80 → redirección a 443.
- **Solo Cloudflare llega al origen**: el grupo de seguridad del ALB admite 80/443 solo desde los rangos IP
  publicados por Cloudflare (data source `cloudflare_ip_ranges`), más la regla de Host.
- **IP real del cliente**: nginx toma `CF-Connecting-IP` solo cuando la petición viene del CIDR de la VPC
  (`set_real_ip_from 10.40.0.0/16`), y sigue siendo el único salto de confianza para los servicios
  (`TRUSTED_PROXY_HOPS=1`).
- **SSL Full (strict) solo para `elearning`**: el modo SSL general de la zona **no se toca** (kawsay sigue igual).
  Una *Configuration Rule* (Rules → Configuration Rules, disponible en el plan gratuito) con la expresión
  `http.host eq "elearning.kawsayyuyay.site"` y el ajuste *SSL = Full (strict)* aplica el modo estricto solo a ese
  hostname. La crea la estudiante a mano (el token solo tiene DNS) **antes de `crear`**: si la zona estuviera en
  *Flexible*, Cloudflare hablaría con el origen por HTTP, el listener 80 del ALB redirigiría a HTTPS y habría un
  bucle de redirecciones. La regla no afecta a nada mientras el registro `elearning` no exista, y se conserva al
  apagar y al destruir (no cuesta). Pasos exactos en `quickstart.md` §3.1.
- **Alternativas**: certificado de origen de Cloudflare importado en ACM (requiere más permisos en el token);
  CloudFront (descartado en ADR-010).

## R4. Base de datos: RDS PostgreSQL 16 + PgBouncer en ECS

- **Decisión**: RDS `db.t4g.micro`, Single-AZ, 20 GB gp3, pgvector (`CREATE EXTENSION vector` en la migración),
  copias automáticas 1 día, sin instantánea final al destruir, `deletion_protection=false` (demo), sin acceso
  público. PgBouncer (imagen `edoburu/pgbouncer` fijada por versión y copiada a ECR) como servicio ECS en modo
  transacción; los servicios usan `DATABASE_URL` → PgBouncer. Nivel **carga**: añade una réplica de lectura
  `db.t4g.micro` y se configura `DATABASE_REPLICA_URL` en auth y catalog (ya soportado), siempre a través de un
  segundo PgBouncer (`pgbouncer-replica`, misma imagen) para no romper la regla «siempre vía PgBouncer».
- **TLS hacia RDS** (decisión de implementación): el grupo de parámetros fija `rds.force_ssl=1`; PgBouncer usa
  `SERVER_TLS_SSLMODE=require` y `DIRECT_URL` lleva `sslmode=require` (Prisma cifra sin validar la CA; el script de
  migraciones usa `no-verify` para `pg`). Cifra el tráfico dentro de la VPC sin empaquetar la CA de RDS.
- **Precio**: instancia US$ 0,016/h; gp3 US$ 0,115/GB-mes.
- **Excepción**: las migraciones (`prisma migrate deploy`) se conectan directas al primario (`DIRECT_URL`) porque no
  funcionan en modo transacción; es la misma excepción que en local. Ver Complexity Tracking del plan.

## R5. Redis: ElastiCache Redis OSS 7.1, un nodo `cache.t4g.micro`

- **Decisión**: replication group de 1 nodo `cache.t4g.micro` (Redis OSS 7.1), cifrado en tránsito desactivado
  dentro de la VPC privada (los clientes actuales usan `redis://`), solo accesible desde las tareas. Nivel
  **carga**: 1 réplica adicional.
- **Precio**: US$ 0,016/h por nodo. (Valkey costaría US$ 0,0128/h, pero el requisito es Redis 7.)
- **ElastiCache no se puede detener**: solo existe crear o borrar (ver R7).

## R6. Secretos: SSM Parameter Store (SecureString), cargados desde `.env`

- **Decisión**: parámetros `SecureString` estándar bajo `/elearning/demo/<servicio>/<VARIABLE>` (cifrados con la
  clave administrada `aws/ssm`, **gratis**). ECS los inyecta como `secrets` al arrancar la tarea.
  - Terraform crea solo el **nombre** del parámetro con valor marcador y `ignore_changes = [value]`.
  - El comando `secretos` lee `.env` local y hace `put-parameter` para cada uno, **sin imprimir valores**
    (solo nombre, prefijo y longitud). Así las llaves de terceros (Culqi, Groq, Cloudflare Stream, JWT) nunca
    pasan por el estado de Terraform.
  - La contraseña de la base y el `INTERNAL_API_TOKEN` los genera Terraform (`random_password`): quedan en el
    estado, que vive en un bucket S3 privado, cifrado y versionado (acceso solo con el perfil `elearning`).
- **Alternativas**: Secrets Manager (US$ 0,40/secreto-mes; ~US$ 8/mes con ~20 secretos sin ventaja real aquí);
  contraseña administrada por RDS (Secrets Manager) que no se puede componer en `DATABASE_URL`.

## R7. Apagar y encender (FR-006a/b) — opción elegida: detener y retirar, no destruir

Comparación de las dos opciones pedidas:

| | **A. Detener y retirar (elegida)** | B. `destroy` + `apply` completos |
|---|---|---|
| Qué se apaga | Servicios ECS a 0, RDS detenida, ALB y DNS `elearning` retirados | Todo, con instantánea de RDS |
| Qué queda | VPC, RDS detenida (disco), Redis, ECR, SSM, ACM, SES, Cloud Map, IAM | ECR, instantánea, estado |
| Datos | Intactos (base + Redis: sesiones, colas, idempotencia) | Base desde instantánea; Redis perdido |
| Costo apagado | ≈ US$ 0,50/día | ≈ US$ 0,05/día |
| Tiempo para encender | ≈ 10–15 min | ≈ 30–40 min |
| Riesgos | RDS se reenciende sola a los 7 días | Re-verificar SES (DKIM hasta 72 h) y los destinatarios; validar ACM de nuevo; restaurar instantánea con otro nombre; más puntos de fallo |

- **Decisión**: opción A. La diferencia es ~US$ 0,45/día, pero B obliga a re-verificar SES y los correos de la demo
  en cada encendido y es menos confiable antes de una sustentación.
- **Redis se conserva encendido al apagar** (US$ 0,384/día): borrarlo ahorraría ese monto pero perdería sesiones,
  grupos de consumidores de los Streams (eventos aún no procesados) y claves de idempotencia de pagos. Variable
  `apagado_borra_redis` (por defecto `false`) para quien prefiera ahorrar más aceptando ese riesgo (≈ US$ 0,11/día
  apagado).
- **Comandos** (`infra/aws/scripts/elearning.sh`, ver contracts/ops-cli.md):
  - `apagar`: (1) `terraform apply -var encendido=false` → servicios ECS a 0, autoescalado a 0, borra ALB, listeners
    y registro DNS `elearning`; (2) `aws rds stop-db-instance` (y la réplica, si existe, se borra antes);
    (3) muestra el costo diario apagado. Idempotente: si ya está apagado no hace nada.
  - `encender`: (1) `aws rds start-db-instance` y espera `available` (≈ 5–8 min); (2) `terraform apply
    -var encendido=true` (ALB ≈ 3 min, servicios ECS); (3) espera servicios estables; (4) prueba de humo.
    **Tiempo total esperado: 10–15 min** (objetivo de la spec: < 20 min).
- **Límite de AWS**: una RDS detenida se reenciende sola a los 7 días. El runbook lo advierte y `estado` lo
  detecta; basta volver a ejecutar `apagar` (idempotente). Si el entorno quedará apagado semanas, conviene
  `destruir`.
- Las dos operaciones piden confirmación y muestran el costo antes de ejecutar (FR-002).

## R8. Estimación de costos (FR-006b)

### Tamaño de tareas (nivel normal: 1 tarea mínima por servicio)

| Contenedor | vCPU | Memoria | US$/h |
|---|---|---|---|
| web, gateway, pgbouncer, catalog, purchase, progress, certificate, notification-worker (8) | 0,25 | 0,5 GB | 0,01234 c/u |
| auth (argon2) | 0,5 | 1 GB | 0,02469 |
| ai-assistant (modelo e5 en memoria) | 0,5 | 2 GB | 0,02913 |
| **Total cómputo** (10 tareas) | | | **0,1525** |

Fargate x86: US$ 0,04048 por vCPU-h y US$ 0,004445 por GB-h.

### Costo por día

| Recurso | Encendido normal | Encendido carga¹ | Apagado |
|---|---|---|---|
| Fargate (10 / 20 tareas) | 3,66 | 7,32 | 0 |
| IPv4 públicas (12 / 22) | 1,44 | 2,64 | 0 |
| ALB (hora + LCU) | 0,73 | 1,00 | 0 |
| RDS t4g.micro (1 / 2 instancias) | 0,38 | 0,77 | 0 |
| RDS disco gp3 20 GB (1 / 2) | 0,08 | 0,15 | 0,08 |
| ElastiCache t4g.micro (1 / 2 nodos) | 0,38 | 0,77 | 0,38 |
| CloudWatch Logs (≈ 0,1 / 0,6 GB/día, 3 días) | 0,05 | 0,30 | 0 |
| Cloud Map + zona privada | 0,05 | 0,07 | 0,02 |
| ECR (≈ 3 GB, últimas 3 versiones) | 0,01 | 0,01 | 0,01 |
| SSM, KMS `aws/ssm`, ACM, SES (< 200 correos), estado S3 | ≈ 0 | ≈ 0 | ≈ 0 |
| **Total por día** | **≈ 6,80** | **≈ 13,00** | **≈ 0,50** |
| Total por mes si quedara 24 h × 30 días | ≈ 204 | ≈ 390 | ≈ 15 |

¹ Nivel carga = 2 tareas mínimas por servicio, réplica de lectura de RDS y réplica de Redis, sin contar los picos de
autoescalado durante k6 (tope de 4 tareas por servicio). Un pico de 3 h al tope agrega ≈ US$ 1,5–2.

Apagado con `apagado_borra_redis=true`: ≈ US$ 0,11/día. Reducción apagado/encendido: 93 % (con Redis) o 98 % (sin
Redis); la spec pide ≥ 80 %.

### Con Fargate Spot (R17, capacidad por defecto en días de trabajo)

Solo cambia el cómputo de ECS (≈ −70 %); todo lo demás es igual.

| Estado | On-demand US$/día | **Spot US$/día** |
|---|---|---|
| Encendido, nivel normal | 6,79 | **≈ 4,23** (cómputo 3,66 → 1,10) |
| Encendido, nivel carga (incl. PgBouncer de la réplica) | 13,88 | **≈ 8,34** |
| Apagado | 0,49 | 0,49 |

### Desglose por servicio (US$/día; las IPv4 públicas van con quien las usa)

| Servicio | Encendido normal | Encendido carga | Apagado | Detalle |
|---|---|---|---|---|
| ECS Fargate (cómputo + IPv4 de tareas) | 4,86 (Spot 2,30) | 9,72 (Spot 4,60) | 0 | 10 / 20 tareas: 3,66 + 1,20 / 7,32 + 2,40 |
| ALB (hora + LCU + 2 IPv4) | 0,97 | 1,24 | 0 | 0,54 + 0,19 + 0,24 / 0,54 + 0,46 + 0,24 |
| RDS (instancia + disco gp3 20 GB) | 0,46 | 0,92 | 0,08 | 1 / 2 instancias; apagada solo cobra disco |
| ElastiCache Redis | 0,38 | 0,77 | 0,38 | 1 / 2 nodos; no se puede detener |
| ECR | 0,01 | 0,01 | 0,01 | ≈ 3 GB |
| CloudWatch Logs | 0,05 | 0,30 | ≈ 0 | ≈ 0,1 / 0,6 GB ingeridos por día |
| Otros (zona privada, Cloud Map, S3 estado; SSM, ACM, SES ≈ 0) | 0,05 | 0,07 | 0,02 | |
| **Total** | **6,79** | **13,03** | **0,49** | carga sin picos de autoescalado |

### Ejemplo: 8 días encendidos en un mes de 30 días

| Escenario | Cálculo | Total |
|---|---|---|
| 8 días × 24 h en nivel normal, 22 días apagado | 8 × 6,80 + 22 × 0,50 | **≈ US$ 65** |
| 8 días × 10 h en nivel normal (se apaga cada noche), resto apagado | 80 h × 0,283 + 640 h × 0,021 | **≈ US$ 36** |
| Como el primero, pero 1 de los 8 días en nivel carga (k6) | 7 × 6,79 + 1 × (13,03 + ≈ 2 de picos) + 22 × 0,49 | **≈ US$ 73** |

Con Spot en los días de trabajo:

| Escenario | Cálculo | Total |
|---|---|---|
| 8 días × 24 h normal en Spot + 22 apagado | 8 × 4,23 + 22 × 0,49 | **≈ US$ 45** |
| 7 días Spot + 1 día de sustentación on-demand + 22 apagado | 7 × 4,23 + 6,79 + 22 × 0,49 | **≈ US$ 47** |
| 8 días × 10 h en Spot, resto apagado | 80 h × 0,176 + 640 h × 0,020 | **≈ US$ 27** |

Desglose on-demand del primer escenario (8 × 24 h normal + 22 días apagado): ECS 38,88 · ALB 7,78 · RDS 5,38 (3,69 encendida
+ 1,69 disco apagada) · ElastiCache 11,52 · ECR 0,30 · Logs 0,40 · Otros 0,84 = **US$ 65,10**.

Costos únicos o fuera del entorno: bucket S3 del estado (céntimos/mes, se conserva tras destruir), minutos de
GitHub Actions (dentro del plan gratuito), Budgets (gratis).

### Cómo se muestra antes de crear

`elearning.sh costo [normal|carga]` imprime la tabla con los tamaños configurados (calculada a partir de las
variables de Terraform y estos precios, guardados en `infra/aws/precios-us-east-1.json` con su fecha de consulta),
seguida de `terraform plan` con el número de recursos a crear. La estimación es una cota razonable, no una factura;
la comparación con el costo real (SC-003) se hace con Cost Explorer filtrando por el tag `Project=elearning-eis`.

## R9. Correo: SES con API v2 y rol de la tarea (sin SMTP)

- **Decisión**: nuevo adaptador `SesEmailSender` (puerto `EmailSender` existente) con `@aws-sdk/client-sesv2` y el
  rol IAM de la tarea; `EMAIL_SENDER=ses`, `SES_REGION=us-east-1`, `MAIL_FROM="EIS-UNSCH E-learning
  <no-reply@elearning.kawsayyuyay.site>"`.
- **Por qué**: la interfaz SMTP de SES exige credenciales derivadas de una access key de IAM de larga duración; con
  la API y el rol de la tarea no hay llave que guardar ni rotar. El rol solo puede `ses:SendEmail` desde esa
  identidad.
- **Identidad y DNS (FR-019a)**: identidad de dominio `kawsayyuyay.site` con Easy DKIM (RSA 2048). Terraform crea en
  Cloudflare los **3 CNAME** `<token>._domainkey.kawsayyuyay.site` (sin proxy) y un dominio MAIL FROM propio
  `bounce.elearning.kawsayyuyay.site` (MX `feedback-smtp.us-east-1.amazonses.com` + TXT `v=spf1
  include:amazonses.com ~all`). Ninguno choca con los registros existentes; **no se toca** el SPF ni los MX de la
  raíz (reenvío de Namecheap). DMARC de la raíz queda fuera de alcance (afectaría a kawsay); se anota como
  recomendación.
- **Destinatarios de la demo (FR-019b)**: variable `ses_destinatarios_demo` (lista) en
  `infra/aws/terraform/demo.auto.tfvars` (ignorado por git; `demo.auto.tfvars.example` con marcadores). Por cada
  correo Terraform crea una identidad de correo y AWS envía un enlace de confirmación que hay que abrir. Lista
  sugerida: correo de la estudiante, del docente evaluador, una cuenta de estudiante de prueba, una de docente de
  prueba y la de la Dirección semilla.
- **Acceso de producción (FR-019c)**: consola de SES → *Account dashboard* → *Request production access*; tipo de
  correo *Transactional*; URL del sitio; caso de uso en español/inglés (verificación de cuenta, recuperación de
  contraseña, confirmación de compra y certificado; volumen < 100/día; manejo de rebotes por SES y lista de
  supresión de la cuenta). Respuesta típica en ~24 h (puede pedir más datos). Plan B si no llega a tiempo: verificar
  el correo del docente antes de la sustentación. El texto propuesto queda en el runbook.

## R10. Imágenes y registro

- **Decisión**: un repositorio ECR por imagen (`elearning/<nombre>`), etiquetas **inmutables** con el SHA corto del
  commit, escaneo al subir, política de ciclo de vida: conservar las últimas 3. `force_delete=true` para que
  `destruir` no se bloquee.
- Imágenes nuevas: `gateway` (nginx 1.27 + `infra/aws/nginx/ecs.conf` horneado), `pgbouncer` (copia fijada de
  `edoburu/pgbouncer` para no depender de Docker Hub) y `migrator` (etapa de build con dependencias de desarrollo:
  ejecuta `prisma migrate deploy` de los 7 servicios con `DIRECT_URL` y las semillas idempotentes).
- **ai-assistant**: el Dockerfile descarga `Xenova/multilingual-e5-small` (q8) a `/models` en una etapa de build
  (`EMBEDDING_CACHE_DIR=/models`), y una prueba de imagen arranca el contenedor **sin red de salida** y comprueba que
  genera un embedding (FR-014).
- Construcción local en WSL, **una imagen a la vez** (regla del proyecto); en CI, matriz con `max-parallel: 2`.

## R11. Versión desplegada, CI/CD y reversión

- **Decisión**:
  - Proveedor OIDC `token.actions.githubusercontent.com` y rol `elearning-github-deploy` cuyo trust exige
    `repo:carmen-qs/elearning-eis-unsch:environment:demo`. Permisos: push a los repos ECR `elearning/*`,
    `ecs:RegisterTaskDefinition/UpdateService/RunTask/Describe*` sobre el clúster `elearning-demo`,
    `iam:PassRole` solo de los roles de tarea, escribir `/elearning/demo/image_tag`. **Sin** permisos para crear
    infraestructura (FR-034).
  - Workflow `.github/workflows/deploy.yml` (`workflow_dispatch`, environment `demo` con aprobación): verifica que
    el entorno esté encendido (si no, falla con mensaje claro), construye y publica imágenes con la etiqueta del
    SHA, ejecuta la tarea `migrator` y espera su éxito, registra nuevas revisiones de las definiciones de tarea con
    la nueva etiqueta y actualiza los servicios; espera estabilidad.
  - **Reversión**: `deployment_circuit_breaker { enable = true, rollback = true }` en cada servicio ECS; si la nueva
    revisión no pasa la salud del ALB/contenedor, ECS vuelve a la anterior (etiquetas inmutables garantizan que la
    anterior es realmente la versión previa).
  - La etiqueta vigente se guarda en SSM `/elearning/demo/image_tag`; Terraform la lee al encender para no volver a
    una versión vieja.
- **Por qué no Terraform en CI**: evita que un flujo automático pueda crear recursos con costo.

## R12. Borde de Cloudflare: límites y caché (FR-024, FR-025)

- **Restricción**: las reglas de límite de peticiones y de caché son *rulesets* **de toda la zona** (una por fase);
  gestionarlas desde Terraform reemplazaría las reglas que kawsay tenga en la misma fase. Además el plan gratuito
  permite 1 regla de límite y el token solo tiene DNS.
- **Decisión**: se crean **a mano** en el panel, guiadas por el runbook y acotadas a
  `http.host eq "elearning.kawsayyuyay.site"`:
  - *Rate limiting rule*: `URI Path equals /api/purchase/webhooks/payment`, 10 peticiones/10 s por IP, acción
    *Block* 10 s (valores del plan gratuito). Antes se comprueba que kawsay no use ya la única regla gratuita; si
    la usa, queda solo la defensa en nginx.
  - *Cache rule*: `starts_with(http.request.uri.path, "/api/catalog/")` y método GET → *Eligible for cache*,
    respetando `Cache-Control` del origen (el catálogo ya envía `s-maxage`). Los estáticos de Next
    (`/_next/static/`) se cachean por extensión por defecto.
- **Defensa en profundidad**: nginx aplica `limit_req` a la ruta del webhook (p. ej. 5 r/s por IP real, ráfaga 10),
  así el límite existe aunque falte la regla del borde.

## R13. Webhook de Culqi con HTTP Basic opcional (FR-026 a FR-031)

- **Decisión**: middleware `webhookBasicAuth` en `services/purchase/src/http`, montado en la ruta **antes** de
  `express.raw` (el cuerpo no se lee si falla).
  - Config: `CULQI_WEBHOOK_USER` y `CULQI_WEBHOOK_PASSWORD` opcionales; ambas vacías ⇒ desactivado; solo una con
    valor ⇒ error de configuración al arrancar.
  - Compara `SHA-256(usuario:contraseña recibidos)` con `SHA-256(esperado)` usando `crypto.timingSafeEqual`
    (mismo largo siempre). Esquema distinto de `Basic`, base64 inválido, sin `:` o sin cabecera ⇒ `401` con
    `WWW-Authenticate: Basic realm="culqi-webhook"` y `AppError` del middleware compartido.
  - El logger compartido (`packages/shared/src/logger.ts`, pino) no registra cabeceras hoy; se le añade `redact`
    defensivo (`*.headers.authorization`, `*.headers.cookie`, `*.password`) y una prueba que captura la salida del
    logger durante un rechazo y comprueba que no aparecen la cabecera, el usuario ni la contraseña.
  - El rechazo cuenta en una métrica/log `webhook.auth_rejected` sin datos sensibles.
- **Pruebas primero**: unitarias del middleware y de integración (supertest) con el `CulqiGateway` falso
  verificando 0 llamadas en los rechazos.
- Contrato: `securitySchemes.culqiWebhookBasic` (http/basic) en `openapi.yaml`, aplicado como seguridad opcional
  (`security: [{}, {culqiWebhookBasic: []}]`) y respuesta `401`.

## R14. Infraestructura como código: Terraform

- **Decisión**: Terraform ≥ 1.10 (instalado en `~/.local/bin` desde releases.hashicorp.com con verificación de
  SHA-256), proveedores `hashicorp/aws ~> 6.0`, `cloudflare/cloudflare ~> 5.0`, `hashicorp/random`.
  - Estado remoto: bucket S3 `elearning-eis-tfstate-<cuenta>` creado por un módulo `bootstrap` aparte (versionado,
    cifrado, bloqueo de acceso público, `use_lockfile = true`, sin DynamoDB). Se conserva tras `destruir`.
  - `provider "aws" { profile = "elearning"; region = "us-east-1"; default_tags { Project, Environment } }` y
    `allowed_account_ids`; el script además compara el ARN de `sts get-caller-identity` con
    `user/elearning-deployer` (o el rol de CI) antes de cualquier comando (FR-004).
  - El token de Cloudflare entra por `CLOUDFLARE_API_TOKEN` **solo en el proceso de Terraform**, tomado de
    `CLOUDFLARE_DNS_API_TOKEN` del `.env` (no se confunde con el token de Stream).
  - Todos los nombres de recursos llevan el prefijo `elearning-demo-`.
- **Pruebas**: `terraform fmt -check`, `terraform validate`, `tflint` y `terraform test` con `mock_provider` que
  verifican: tags por defecto presentes; nombres de registros Cloudflare solo `elearning`, `bounce.elearning`,
  `_domainkey` de SES y validación ACM; `encendido=false` ⇒ 0 tareas, sin ALB, sin registro `elearning`; nivel
  `carga` ⇒ réplica y 2 tareas mínimas; ningún recurso con acceso público a RDS/Redis.

## R15. Autoescalado y salud

- **Decisión**: target tracking por CPU 60 % en todos los servicios con ALB o carga; además
  `ALBRequestCountPerTarget` (1000/min) en el gateway. Topes: normal `max=3` (ai-assistant 2, por límites de
  Groq; notification-worker y pgbouncer 2), carga `max=4`. Salud: `GET /health` en el contenedor (comando `node -e
  fetch` como en compose) y en el target group (gateway `/healthz` propio de nginx). Período de gracia 60 s
  (ai-assistant 120 s por la carga del modelo).
- Registros: un grupo de CloudWatch Logs por servicio `/elearning/demo/<servicio>`, retención 3 días.

## R16. Migraciones, semillas e ingesta en la nube (FR-020, FR-021)

- `elearning.sh migrar` ejecuta la definición de tarea `migrator` con `aws ecs run-task` (mismas subredes y grupo de
  seguridad que las tareas) y espera el código de salida; muestra el final del log. Pasos: `CREATE EXTENSION IF NOT
  EXISTS vector`; `prisma migrate deploy` por servicio; semillas idempotentes (categorías y cursos de demostración
  de `services/catalog/scripts`). La Dirección semilla la crea auth al arrancar (`SEED_DIRECTOR_*` en SSM).
- `elearning.sh ingestar` ejecuta una tarea de una vez con la imagen de ai-assistant que re-ingesta las clases de los
  cursos semilla (reutiliza el caso de uso de ingesta de la spec 012).
- CI ejecuta `migrar` antes de actualizar servicios; `prisma migrate deploy` es idempotente, así que repetirlo no
  aplica dos veces la misma migración.

## R17. Fargate Spot en los días de trabajo (DA-009, FR-007a)

- **Decisión**: variable `capacidad` (`spot` por defecto | `on-demand`). Con `spot`, cada servicio usa la estrategia
  de proveedores de capacidad `FARGATE_SPOT` (peso 1); con `on-demand`, `FARGATE`. La tarea `migrator` siempre
  on-demand (corta y no debe interrumpirse). `stopTimeout` 30 s para que los servicios (todos manejan SIGTERM)
  terminen ordenadamente, y el volcado de latidos de progress no pierde datos: los latidos están en Redis.
- **Precio**: Fargate Spot no tiene precio fijo; en us-east-1 ronda el 70 % de descuento (≈ US$ 0,01214/vCPU-h y
  ≈ US$ 0,00133/GB-h). Se usa ese 70 % para estimar; `elearning.sh costo` lo indica como aproximado.
- **Riesgo**: AWS puede retirar una tarea con 2 min de aviso; con 1 réplica mínima ese servicio queda sin atender
  hasta que ECS lo reemplaza (≈ 1–3 min). Aceptable en días de trabajo; para la sustentación se cambia a
  `on-demand` (≈ 3 min de redespliegue) y para k6 se recomienda on-demand para que las interrupciones no ensucien
  las métricas.
- **Alternativas**: ARM/Graviton (−20 %, descartado en R1); menos tareas uniendo servicios (rompe la arquitectura);
  Savings Plans (compromiso de 1 año, no aplica a una demo).

## R18. Operación desde GitHub Actions (DA-006, FR-032a)

- **Decisión**: workflow `.github/workflows/operar.yml` (`workflow_dispatch`) con entradas `accion`
  (`estado|encender|apagar|nivel|capacidad`) y `valor` (`normal|carga|spot|on-demand`). Ejecuta el mismo
  `infra/aws/scripts/elearning.sh` en modo no interactivo (`--aprobado`), porque la aprobación ya la dio la
  estudiante en el environment.
  - Job `estado` en el environment `lectura` (sin aprobación, rol de solo lectura).
  - Las demás acciones en el environment `operar`, con la estudiante como revisora obligatoria; el job muestra
    primero el costo resultante en el resumen.
  - Rol `elearning-github-operar` (OIDC, trust solo `repo:carmen-qs/elearning-eis-unsch:environment:operar`):
    permisos de los servicios que gestiona Terraform (EC2/VPC, ELB, ECS, RDS start/stop, ElastiCache, SSM bajo
    `/elearning/demo/*`, Cloud Map, Route 53 privada, Logs, ACM, SES, ECR lectura, S3 del estado) con
    `Deny` explícito de `iam:CreateUser`, `iam:CreateAccessKey`, `iam:*LoginProfile`, `organizations:*`,
    `account:*` y de borrar el bucket del estado o el proveedor OIDC. **No** puede ejecutar `destruir` (el script
    lo rechaza si detecta `GITHUB_ACTIONS`).
  - Rol `elearning-github-lectura` para `estado` (Describe/List/Get).
  - Secreto de environment `CLOUDFLARE_DNS_API_TOKEN` en `operar`, que pone la estudiante en la interfaz de
    GitHub (el token solo puede editar DNS de la zona y vence a los 90 días).
- **Concurrencia**: `concurrency: elearning-demo` para que no corran dos operaciones a la vez; el bloqueo nativo del
  estado de Terraform es la segunda barrera.
- **Minutos**: `encender` ≈ 10–15 min de runner; cabe en el plan gratuito del repo privado.

# Implementation Plan: Despliegue en AWS y Cloudflare

**Branch**: `013-despliegue-aws-cloudflare` | **Date**: 2026-12-09 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/013-despliegue-aws-cloudflare/spec.md`

## Summary

Publicar la plataforma completa en `https://elearning.kawsayyuyay.site` con la infraestructura descrita en
Terraform (perfil `elearning`, us-east-1, tags `Project=elearning-eis`/`Environment=demo`):

- **Cloudflare** hace de proxy, CDN y SSL hacia un ALB con certificado de ACM; SSL Full (strict) se aplica solo a
  este hostname con una Configuration Rule creada a mano (el modo SSL de la zona no cambia). El ALB solo admite IPs de
  Cloudflare y envía todo al gateway nginx.
- El gateway reparte el tráfico a la web y a los 7 servicios en **ECS Fargate**, que se encuentran entre sí con
  Cloud Map.
- La base es **RDS PostgreSQL 16 + pgvector**, siempre detrás de PgBouncer en ECS. Redis es **ElastiCache Redis
  7.1**.
- Los secretos van en **SSM Parameter Store** y se cargan desde `.env` sin imprimirse. Las imágenes se guardan en
  **ECR** con etiquetas inmutables; la de ai-assistant trae el modelo e5 incluido.
- El correo sale por **SES con la API y el rol de la tarea**. El dominio se verifica con DKIM creado en Cloudflare
  por Terraform, hay una lista de destinatarios de demo y una guía para pedir acceso de producción.
- El CLI `elearning.sh` cubre todo el ciclo de vida: costo, crear, migrar, humo, **apagar/encender** (detener y
  retirar, no destruir), nivel normal/carga y destruir.
- CI/CD es un despliegue manual en GitHub Actions con OIDC y reversión automática. Además, botones en *Actions*
  (`operar.yml`) para estado, encender, apagar, nivel y capacidad, con aprobación en un environment protegido.
- Los contenedores usan **Fargate Spot** en los días de trabajo y on-demand para la sustentación (una variable).
- En código, se añade **Basic Auth opcional al webhook de Culqi** y se limitan las peticiones a esa ruta en nginx
  y en el borde.

### Costos (detalle en [research.md R8](research.md#r8-estimación-de-costos-fr-006b))

| Estado | Spot US$/día (defecto) | On-demand US$/día |
|---|---|---|
| Encendido, nivel normal (10 tareas, RDS y Redis micro) | **≈ 4,23** | ≈ 6,79 |
| Encendido, nivel carga (20 tareas + réplicas) | **≈ 7,91** | ≈ 13,03 (+ ≈ 2 en picos de k6) |
| Apagado (RDS detenida, Redis conservado, sin ALB ni tareas) | **≈ 0,49** | ≈ 0,49 |
| Apagado borrando Redis (opcional) | ≈ 0,11 | ≈ 0,11 |

**Ejemplo, 8 días encendidos en un mes de 30**:

- 8 × 24 h en Spot: **≈ US$ 45** (on-demand ≈ 65).
- 7 días en Spot + 1 día de sustentación on-demand: **≈ US$ 47**.
- 8 × 10 h en Spot, apagando cada noche: **≈ US$ 27**.

**Tiempo para volver a estar listo tras `encender`**: 10–15 min. Primera creación: 20–30 min, más las imágenes la
primera vez.

## Technical Context

**Language/Version**: Terraform ≥ 1.10 (HCL), Bash 5 (CLI de operación), TypeScript 5 / Node 22 (cambios en purchase,
notification-worker, shared), Dockerfiles, YAML de GitHub Actions.

**Primary Dependencies**: proveedores `hashicorp/aws ~> 6.0`, `cloudflare/cloudflare ~> 5.0`, `hashicorp/random`;
`@aws-sdk/client-sesv2` (notification-worker); `aws-actions/configure-aws-credentials`,
`aws-actions/amazon-ecr-login`; nginx 1.27, `edoburu/pgbouncer` (versión fijada).

**Storage**: RDS PostgreSQL 16 (pgvector) vía PgBouncer (transacción); ElastiCache Redis OSS 7.1; PDF de certificados
en PostgreSQL; estado de Terraform en S3 (bloqueo nativo).

**Testing**: Vitest + supertest (webhook Basic Auth, adaptador SES, redact del logger); `terraform validate`,
`tflint`, `terraform test` con `mock_provider`; `shellcheck` del CLI; prueba de imagen de ai-assistant sin red;
prueba de humo contra el entorno real (`elearning.sh humo`).

**Target Platform**: AWS us-east-1 (ECS Fargate Linux/x86_64), Cloudflare (plan gratuito), WSL2 Ubuntu 24.04 como
estación de operación (Docker dentro de WSL, sin Docker Desktop).

**Project Type**: infraestructura + cambios acotados en servicios web existentes (monorepo).

**Performance Goals**: inicio < 3 s desde Perú (SC-006); réplica reemplazada < 2 min (SC-007); encender < 20 min
(SC-001a); prueba de humo 6/6.

**Constraints**: costo aprobado antes de crear; apagado ≥ 80 % más barato (logrado: 93 %); cero secretos en
repo/imágenes/registros; no tocar kawsay (misma cuenta) ni la zona fuera de `elearning`; builds locales en secuencia;
token de Cloudflare solo DNS.

**Scale/Scope**: 10 servicios ECS + 1 tarea de migración, ~70 recursos de AWS, 7–9 registros DNS, 2 niveles de
capacidad; spec 014 usará el nivel carga.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principio | Cumplimiento | Estado |
|---|---|---|
| I. Sin estado | Tareas sin disco local; PDF en PostgreSQL; sesiones y colas en Redis; el modelo e5 es de solo lectura en la imagen | ✅ |
| II. Hexagonal | SES entra como **nuevo adaptador** del puerto `EmailSender`; Basic Auth es un adaptador `http`; dominio intacto | ✅ |
| III. Spec primero | spec → plan (este) → tasks → analyze → aprobación → implementación | ✅ |
| IV. Prueba primero | Pruebas del middleware, del adaptador SES, del logger y `terraform test` se escriben antes y fallan primero | ✅ |
| V. Contratos primero | `openapi.yaml` de purchase se actualiza antes del código ([contracts/webhook-basic-auth.md](contracts/webhook-basic-auth.md)) | ✅ |
| VI. Datos y PgBouncer | Servicios → PgBouncer; réplica de lectura solo en nivel carga (normal: lecturas al primario/caché) | ⚠️ ver Complexity Tracking |
| VII. Seguridad | SSM SecureString; sin llaves AWS en GitHub (OIDC); RDS/Redis privados; origen solo Cloudflare; Basic Auth en tiempo constante | ✅ |
| VIII. UX en español | CLI, runbook y mensajes en español; la UI no cambia | ✅ |
| IX. Observabilidad | Logs JSON a CloudWatch con id de petición; `/health` en todas las tareas y en el ALB | ✅ (Prometheus/Grafana en 014) |
| X. Simplicidad y costo | Sin NAT, sin Secrets Manager, sin S3 para PDF, un solo target group, apagar/encender | ✅ |

**Re-check post diseño (Fase 1)**: sin violaciones nuevas. Las dos desviaciones están justificadas abajo.

## Project Structure

### Documentation (this feature)

```text
specs/013-despliegue-aws-cloudflare/
├── plan.md              # Este archivo
├── research.md          # Decisiones R1–R16 y costos
├── data-model.md        # Entorno, estados, recursos, catálogo de secretos
├── quickstart.md        # Validación de extremo a extremo
├── contracts/
│   ├── ops-cli.md             # CLI elearning.sh, variables y salidas de Terraform, deploy.yml
│   └── webhook-basic-auth.md  # Delta de openapi.yaml de purchase
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks (siguiente paso)
```

### Source Code (repository root)

```text
infra/aws/
├── bootstrap/                   # bucket S3 del estado (se crea una vez, se conserva)
│   └── main.tf
├── terraform/
│   ├── versions.tf  providers.tf  variables.tf  outputs.tf  locals.tf
│   ├── network.tf               # VPC, subredes públicas, IGW, SG (ALB solo Cloudflare)
│   ├── alb.tf  acm.tf           # ALB (count = encendido), certificado + validación DNS
│   ├── ecs.tf  services.tf      # clúster, definiciones de tarea, servicios, autoescalado, Cloud Map
│   ├── rds.tf  redis.tf         # RDS + réplica (carga), ElastiCache
│   ├── ecr.tf  ssm.tf  iam.tf   # repos, parámetros (marcadores), roles de tarea/ejecución
│   ├── github-oidc.tf           # proveedor OIDC + rol de despliegue
│   ├── ses.tf                   # identidad de dominio, DKIM, MAIL FROM, destinatarios
│   ├── cloudflare.tf            # registros elearning, validación ACM, DKIM, bounce
│   ├── demo.auto.tfvars.example
│   └── tests/*.tftest.hcl       # tags, DNS permitidos, apagado, nivel carga
├── docker/
│   ├── gateway.Dockerfile  pgbouncer.Dockerfile  migrator.Dockerfile
├── nginx/ecs.conf               # apps.conf con nombres *.elearning.internal, real_ip de Cloudflare, limit_req webhook
├── precios-us-east-1.json       # precios usados por `costo` (con fecha)
└── scripts/
    ├── elearning.sh             # CLI (contracts/ops-cli.md)
    └── lib/{guardia,costo,secretos,humo}.sh

services/purchase/src/http/middleware/webhook-basic-auth.ts (+ tests, config, openapi.yaml, README.md)
services/notification-worker/src/infrastructure/email/ses-email-sender.ts (+ tests, config)
services/ai-assistant/Dockerfile                 # descarga del modelo e5 en el build
packages/shared/src/logger.ts                    # redact defensivo (+ test)
.github/workflows/deploy.yml
.env.example                                     # nuevas variables (marcadores)
.gitignore                                       # *.tfvars reales, .terraform/, *.tfstate*
docs/runbook-despliegue.md
docs/adr/ADR-022-despliegue-aws-cloudflare-demo.md
docs/roadmap-specs.md                            # estado de 013
```

**Structure Decision**: la infraestructura vive en `infra/aws/` junto a la de desarrollo (`infra/docker-compose.yml`),
con un solo módulo raíz de Terraform y archivos por componente; no se crean módulos reutilizables porque hay un solo
entorno (principio X). Los cambios de código se limitan a adaptadores (`http`, `infrastructure`) de purchase y
notification-worker, al logger compartido y a Dockerfiles.

## Fases de implementación (para /speckit-tasks)

1. **Preparación (sin costo)**: instalar Terraform y tflint en `~/.local/bin`, `.gitignore`, esqueleto de
   `infra/aws`, guardia de identidad, `elearning.sh validar|costo|plan`.
2. **Código de aplicación (sin costo, prueba primero)**:
   - Basic Auth del webhook: contrato → pruebas → middleware → README y `.env.example`.
   - Redact del logger.
   - Adaptador SES con cliente falso.
   - Modelo e5 en la imagen de ai-assistant, con prueba sin red.
   - Imágenes gateway, pgbouncer y migrator.
   - `ecs.conf` con `limit_req`.
3. **Terraform (sin costo hasta `apply`)**: red, ECR, SSM, IAM/OIDC, ACM, SES, Cloudflare, RDS, Redis, ECS, ALB y
   autoescalado, más las variables `encendido`, `nivel` y `apagado_borra_redis`. Lo cubre `terraform test` con
   mocks.
4. **CLI completo**: secretos, imágenes, crear, migrar, ingestar, humo, estado, apagar, encender, nivel y destruir.
5. **🛑 Puerta de aprobación de costo**: mostrar `costo` + `plan` y esperar el «sí» de la estudiante. Luego
   bootstrap → imágenes → secretos → crear → migrar → ingestar.
6. **Pasos manuales guiados**: antes de `crear`, la Configuration Rule de SSL Full (strict) solo para
   `elearning.kawsayyuyay.site` (quickstart §3.1). Después de `crear`: confirmar SES, reglas de límite y caché de
   Cloudflare, configurar el CulqiPanel. Luego, humo y evidencias. El modo SSL de la zona no se toca.
7. **Ciclo apagar → encender medido**: costo apagado y tiempo de arranque reales, registrados en las evidencias.
8. **CI/CD**: `deploy.yml` y environment `demo` en GitHub; despliegue de prueba.
9. **Documentación**: runbook (incluye la solicitud de acceso de producción de SES con texto propuesto), ADR-022 y
   roadmap. Se cierra apagando el entorno.

Cada fase con costo se detiene para pedir aprobación y muestra el costo por día y por mes, más cómo destruir todo
(`elearning.sh destruir`).

## Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Cambiar el SSL de la zona rompería kawsay | No se cambia: Configuration Rule por hostname solo para `elearning` |
| Bucle de redirecciones si la zona está en *Flexible* | La regla se crea antes de `crear`; `humo` detecta un 301 hacia sí mismo y el runbook lo explica |
| La única regla gratuita de límite de Cloudflare ya la usa kawsay | `limit_req` en nginx como defensa; el runbook explica la decisión |
| RDS detenida se reenciende a los 7 días | `estado` lo detecta; `apagar` es idempotente; aviso de Budgets |
| SES sandbox: el docente no verificado no recibe correo | Lista de destinatarios + solicitud de producción con anticipación (≈ 24 h) |
| Límites de Groq (429) en la demo | Mensaje de indisponibilidad (spec 012); ai-assistant tope 2 tareas |
| El token DNS vence a los 90 días | Terraform falla temprano; renovación en el runbook |
| Minutos de Actions en repo privado | Despliegue manual, `max-parallel: 2`, caché de capas |

## Complexity Tracking

| Desviación | Por qué | Alternativa más simple/fiel descartada porque |
|---|---|---|
| Nivel normal sin réplica de lectura (principio VI pide lecturas a réplica o caché) | Ahorra ≈ US$ 0,46/día. Las lecturas calientes ya salen de la caché (Redis + borde) y `DATABASE_REPLICA_URL` vacío hace que auth y catalog lean del primario, como en local | Tener réplica siempre duplica el costo de la base sin beneficio medible fuera de k6; el nivel carga la activa |
| Migraciones directas al primario, sin PgBouncer (principio VI) | `prisma migrate deploy` necesita una sesión y no funciona en modo transacción. Es la misma excepción que en local (`DIRECT_URL`), solo para la tarea `migrator` | Una conexión de sesión por PgBouncer requeriría otro pool en modo sesión solo para migrar |
| Instancia única de RDS y Redis en una zona (la propuesta pide réplica y primario más réplica) | Entorno demo con presupuesto (RNF-13). Se documenta en ADR-022 | La alta disponibilidad real no se evalúa en la demo; el nivel carga añade réplicas para k6 |

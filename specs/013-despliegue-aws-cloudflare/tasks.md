---
description: "Tareas de la spec 013: despliegue en AWS y Cloudflare"
---

# Tasks: Despliegue en AWS y Cloudflare

**Input**: `specs/013-despliegue-aws-cloudflare/` (plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md)

**Tests**: obligatorios por la constitución (principio IV, prueba primero). Las pruebas se escriben antes y deben
fallar primero. En la infraestructura, «prueba» = `terraform test` con `mock_provider`, `shellcheck` y verificaciones
del CLI.

**Reglas de ejecución**:

- 💲 = la tarea genera costo. **No se ejecuta sin la aprobación explícita de la estudiante**, mostrando antes el
  costo por día y por mes (`elearning.sh costo`) y cómo destruir todo (`elearning.sh destruir`).
- 🖐 = paso manual de la estudiante en una consola web, guiado paso a paso; se espera su confirmación.
- Siempre `AWS_PROFILE=elearning`. Nunca imprimir secretos (solo prefijo y longitud). Builds de imágenes en
  secuencia. Evidencias solo en `.local-evidencias/013/`. Commits en inglés, sin push ni PR sin avisar.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: se puede hacer en paralelo (archivos distintos, sin dependencias pendientes)
- **[Story]**: historia de usuario de spec.md (US1…US6)

---

## Phase 1: Setup (sin costo)

**Purpose**: herramientas y esqueleto de `infra/aws/`.

- [X] T001 Instalar Terraform ≥ 1.10 y tflint en `~/.local/bin` desde sus releases oficiales verificando SHA-256; anotar versiones en `infra/aws/README.md`
- [X] T002 [P] Añadir a `.gitignore`: `infra/aws/**/.terraform/`, `*.tfstate*`, `infra/aws/terraform/demo.auto.tfvars` y `*.tfplan` (el `.terraform.lock.hcl` sí se versiona)
- [X] T003 [P] Crear el esqueleto de carpetas de plan.md («Source Code»): `infra/aws/{bootstrap,terraform/tests,docker,nginx,scripts/lib}` con `infra/aws/README.md` en español que apunte al runbook
- [X] T004 [P] Crear `infra/aws/terraform/demo.auto.tfvars.example` con marcadores para `cuenta_aws_permitida` y `ses_destinatarios_demo` (contracts/ops-cli.md «Variables»)
- [X] T005 [P] Crear `infra/aws/precios-us-east-1.json` con los precios de research.md R8 y la fecha de consulta (2026-12-09)

---

## Phase 2: Foundational (bloquea todas las historias, sin costo)

**Purpose**: guardia de identidad, base de Terraform, CLI mínimo y piezas compartidas.

**⚠️ CRITICAL**: ninguna historia empieza antes de terminar esta fase.

### Pruebas primero

- [X] T006 [P] Escribir `infra/aws/terraform/tests/tags_y_nombres.tftest.hcl` (mock_provider aws/cloudflare/random): todo recurso tiene `Project=elearning-eis` y `Environment=demo` y prefijo `elearning-demo-`; la variable `subdominio` solo admite `elearning`; `log_retention_days ≤ 7`; valores de data-model.md `Entorno demo.nivel` (solo `normal|carga`), `Entorno demo.encendido`, `Entorno demo.apagado_borra_redis` (booleanos con sus defectos) y `Entorno demo.capacidad` (solo `spot|on-demand`, defecto `spot`) (contracts/ops-cli.md «Variables»)
- [X] T007 [P] Escribir `infra/aws/scripts/tests/guardia.test.sh`: con un `aws` simulado en el PATH, `elearning.sh estado` sale con código 3 si el ARN no es `user/elearning-deployer` y nunca usa el perfil `default` (contracts/ops-cli.md «Reglas comunes» 1–2, 7)
- [X] T008 [P] Escribir prueba en `packages/shared/src/logger.test.ts`: un log con `req.headers.authorization`, `headers.cookie` y `password` sale redactado (research.md R13)

### Implementación

- [X] T009 Implementar `redact` defensivo en `packages/shared/src/logger.ts` hasta que pase T008
- [X] T010 Crear `infra/aws/bootstrap/main.tf`: bucket S3 `elearning-eis-tfstate-<cuenta>` versionado, cifrado SSE-S3, bloqueo de acceso público, tags obligatorios, perfil `elearning` (research.md R14)
- [X] T011 Crear `infra/aws/terraform/{versions.tf,providers.tf,variables.tf,locals.tf,outputs.tf}`: backend S3 con `use_lockfile`, proveedores aws ~> 6.0 (`profile="elearning"`, `region="us-east-1"`, `allowed_account_ids`, `default_tags`), cloudflare ~> 5.0, random; variables con validaciones de contracts/ops-cli.md; salidas sin secretos
- [X] T012 Crear `infra/aws/terraform/network.tf`: VPC `10.40.0.0/16`, 2 subredes públicas (us-east-1a/b), IGW, rutas, SG `alb` (80/443 solo desde `cloudflare_ip_ranges`), SG `tareas` (solo desde ALB y entre tareas), SG `datos` (5432/6379 solo desde tareas) (research.md R1, R3)
- [X] T013 [P] Crear `infra/aws/terraform/ecr.tf`: 12 repos `elearning/<nombre>` (data-model.md §3), etiquetas inmutables, escaneo al subir, ciclo de vida 3 versiones, `force_delete=true` (research.md R10)
- [X] T014 [P] Crear `infra/aws/terraform/ssm.tf`: un parámetro SecureString por variable `env` y `tf` del catálogo (data-model.md §4 «Catálogo de configuración y secretos»), los `env` con valor marcador e `ignore_changes=[value]`; `random_password` para la base e `INTERNAL_API_TOKEN`; parámetro `/elearning/demo/image_tag` para data-model.md `Entorno demo.image_tag` (research.md R6, R11)
- [X] T015 [P] Crear `infra/aws/terraform/iam.tf`: rol de ejecución (leer `/elearning/demo/*` y ECR, escribir logs) y un rol de tarea por servicio; solo notification-worker con `ses:SendEmail` sobre la identidad del dominio (data-model.md §3)
- [X] T016 Crear `infra/aws/scripts/lib/guardia.sh` y `infra/aws/scripts/elearning.sh` con las reglas comunes 1–7 de contracts/ops-cli.md más la verificación temprana del token `CLOUDFLARE_DNS_API_TOKEN` (`/user/tokens/verify`; si venció o no existe, sale con un mensaje claro que remite al runbook, sin imprimirlo) en las órdenes que usan Terraform, y las órdenes `validar`, `costo`, `plan`, `estado` y `bootstrap` (esta última 💲 céntimos, con confirmación) hasta que pase T007
- [X] T017 Implementar `infra/aws/scripts/lib/costo.sh`: tabla de research.md R8 (encendido normal, carga, apagado, apagado sin Redis, ejemplo de 8 días en sus 3 variantes) con el costo estimado de data-model.md `Entorno demo.costo estimado` por estado, calculada desde `precios-us-east-1.json` y los tamaños de data-model.md §3
- [X] T018 Ejecutar `elearning.sh validar` (fmt, validate, tflint, `terraform test`, shellcheck) y dejarlo en verde con T006
- [X] T019 Añadir a `.github/workflows/ci.yml` un job `infra-validar` sin credenciales de AWS ni Cloudflare: instala Terraform y tflint fijados, ejecuta `terraform fmt -check`, `terraform init -backend=false`, `validate`, `terraform test` (mocks), `tflint` y `shellcheck` de `infra/aws/scripts` (constitución: CI en verde antes de integrar)

**Checkpoint**: `elearning.sh costo normal|carga` y `elearning.sh validar` funcionan sin tocar la nube.

---

## Phase 3: User Story 4 — Webhook de Culqi protegido (P2, solo código y sin costo)

Se hace primero porque es código puro y la imagen de purchase que se publique ya debe traerlo.

**Goal**: Basic Auth opcional en `POST /webhooks/payment` con rechazo antes de leer el cuerpo y sin consultar a Culqi.

**Independent Test**: la tabla de 9 casos de contracts/webhook-basic-auth.md pasa en pruebas de integración.

### Pruebas primero

- [X] T020 [US4] Actualizar `services/purchase/openapi.yaml` con `securitySchemes.culqiWebhookBasic`, seguridad opcional y respuesta 401 con `WWW-Authenticate` (contracts/webhook-basic-auth.md «OpenAPI»)
- [X] T021 [P] [US4] Escribir pruebas unitarias en `services/purchase/src/http/middleware/webhook-basic-auth.test.ts`: casos 1–7 y comparación en tiempo constante (contracts/webhook-basic-auth.md «Comportamiento verificable»)
- [X] T022 [P] [US4] Escribir prueba de configuración en `services/purchase/src/infrastructure/config.test.ts`: caso 8 (solo una variable ⇒ no arranca) y validaciones de data-model.md `Credenciales del webhook.usuario`, `Credenciales del webhook.contraseña` y `Credenciales del webhook.coherencia`
- [ ] T023 [P] [US4] Escribir prueba de integración en `services/purchase/tests/integration/webhook-basic-auth.test.ts` (supertest + gateway Culqi falso): en los rechazos 0 llamadas a Culqi y cuerpo no leído; con credenciales correctas el estado del pago lo fija solo la re-consulta al gateway falso aunque el cuerpo diga otra cosa (FR-030); caso 9: la salida capturada del logger no contiene la cabecera, el usuario ni la contraseña

### Implementación

- [X] T024 [US4] Añadir `CULQI_WEBHOOK_USER` y `CULQI_WEBHOOK_PASSWORD` a `services/purchase/src/infrastructure/config.ts` aplicando data-model.md `Credenciales del webhook.usuario`, `Credenciales del webhook.contraseña` y `Credenciales del webhook.coherencia` hasta que pase T022
- [X] T025 [US4] Implementar `services/purchase/src/http/middleware/webhook-basic-auth.ts` (SHA-256 + `timingSafeEqual`, `AppError` 401 `UNAUTHORIZED` «Aviso no autorizado», `WWW-Authenticate`) y montarlo en `services/purchase/src/http/app.ts` antes de `express.raw` hasta que pasen T021 y T023
- [X] T026 [P] [US4] Documentar en `services/purchase/README.md` (mecanismo, credenciales distintas en Integración y Producción, URL pública) y añadir los marcadores a `.env.example`
- [X] T027 [P] [US4] Crear `infra/aws/nginx/ecs.conf` a partir de `infra/nginx/apps.conf`: upstreams `*.elearning.internal` con `resolver 169.254.169.253`, `real_ip_header CF-Connecting-IP` + `set_real_ip_from 10.40.0.0/16`, `limit_req` 5 r/s ráfaga 10 en `/api/purchase/webhooks/payment` (429), `location = /healthz` (research.md R2, R3, R12)
- [ ] T028 [US4] Ejecutar `pnpm --filter @eis/purchase test`, `lint` y `typecheck` en verde; commit `feat(purchase): optional basic auth for the Culqi webhook`

**Checkpoint**: US4 verificada en local; falta solo el paso en el CulqiPanel tras desplegar (T057).

---

## Phase 4: User Story 1 — La plataforma está en línea con su dominio (P1) 🎯 MVP

**Goal**: `https://elearning.kawsayyuyay.site` sirve la web y la API desde AWS, con SSL Full (strict) solo para ese hostname.

**Independent Test**: quickstart.md §4 filas HTTPS, SSL por hostname, HTTP→HTTPS, origen directo, salud ×7, cuenta y catálogo.

### Pruebas primero

- [ ] T029 [P] [US1] Escribir `infra/aws/terraform/tests/borde.tftest.hcl`: los registros de Cloudflare solo pueden ser `elearning`, la validación ACM, los 3 `_domainkey` de SES y `bounce.elearning` (MX+TXT); ninguno en `@` ni `www`; ningún recurso de ajustes de zona ni rulesets; el listener 443 devuelve 404 para hosts ajenos; RDS y Redis sin acceso público (research.md R3, R9; FR-005, FR-012)
- [ ] T030 [P] [US1] Escribir pruebas del adaptador SES en `services/notification-worker/src/infrastructure/email/ses-email-sender.test.ts` con un cliente SESv2 falso (remitente, destinatario, asunto y cuerpo en español; errores de SES ⇒ reintento existente) y de config (`EMAIL_SENDER=ses` exige `SES_REGION` y `MAIL_FROM`)
- [ ] T031 [P] [US1] Escribir `infra/aws/scripts/tests/humo.test.sh` que valide el formato del JSON de humo (data-model.md §6 «Evidencia de despliegue») contra respuestas simuladas, incluido detectar un bucle de 301
- [ ] T032 [P] [US1] Ampliar `infra/scripts/smoke-image.sh` con la prueba de ai-assistant **sin red de salida** (`--network none`) que genera un embedding con el modelo incluido; debe fallar con el Dockerfile actual (FR-014; sirve a US3 escenario 3)

### Implementación: código e imágenes

- [ ] T033 [US1] Implementar `services/notification-worker/src/infrastructure/email/ses-email-sender.ts` (puerto `EmailSender`, `@aws-sdk/client-sesv2`, credenciales del rol de la tarea) y la opción `ses` en `services/notification-worker/src/infrastructure/config.ts` y en el contenedor hasta que pase T030 (research.md R9)
- [ ] T034 [P] [US1] Crear `infra/aws/docker/gateway.Dockerfile` (nginx 1.27-alpine + `ecs.conf` + `nginx.conf` y `proxy_params*` existentes) y `infra/aws/docker/pgbouncer.Dockerfile` (`edoburu/pgbouncer` con versión fijada, modo transacción, escucha 6432)
- [ ] T035 [P] [US1] Crear `infra/aws/docker/migrator.Dockerfile`: etapa con dependencias de desarrollo y los `prisma/` de los 7 servicios; entrypoint que crea `vector`, ejecuta `prisma migrate deploy` por servicio con `DIRECT_URL` y las semillas idempotentes de categorías (research.md R16)
- [ ] T036 [US1] Actualizar `infra/scripts/smoke-image.sh` para construir y comprobar **en secuencia** las imágenes nuevas (gateway, pgbouncer, migrator) en Docker de WSL
- [ ] T037 [US1] Modificar `services/ai-assistant/Dockerfile`: etapa que descarga `Xenova/multilingual-e5-small` (q8) a `/models`, `EMBEDDING_CACHE_DIR=/models` y permisos de `node`, hasta que pase T032 (research.md R10)

### Implementación: Terraform

- [ ] T038 [P] [US1] Crear `infra/aws/terraform/acm.tf` y la parte de validación en `cloudflare.tf`: certificado `elearning.kawsayyuyay.site`, CNAME de validación sin proxy, `aws_acm_certificate_validation`
- [ ] T039 [P] [US1] Crear `infra/aws/terraform/rds.tf`: PostgreSQL 16 `db.t4g.micro` Single-AZ, 20 GB gp3, parámetros con pgvector permitido, backups 1 día, `skip_final_snapshot=true`, `deletion_protection=false`, sin acceso público, SG `datos` (research.md R4)
- [ ] T040 [P] [US1] Crear `infra/aws/terraform/redis.tf`: ElastiCache Redis OSS 7.1, 1 nodo `cache.t4g.micro`, subnet group, SG `datos` (research.md R5)
- [ ] T041 [P] [US1] Crear `infra/aws/terraform/ses.tf` y los registros SES en `cloudflare.tf`: identidad de dominio `kawsayyuyay.site` con Easy DKIM, 3 CNAME `_domainkey`, MAIL FROM `bounce.elearning` (MX + TXT SPF), identidades de correo de `ses_destinatarios_demo` (FR-019a, FR-019b; research.md R9)
- [ ] T042 [US1] Crear `infra/aws/terraform/ecs.tf` y `services.tf`: clúster `elearning-demo`, Cloud Map `elearning.internal`, una definición de tarea por contenedor con tamaño, puerto, `secrets` de SSM, variables `cfg`, `healthCheck` y logs de data-model.md §3 y §4 (sin ningún `ALLOW_FAKE_*`, `PDF_STORAGE=database`), estrategia de capacidad según data-model.md `Entorno demo.capacidad` (`FARGATE_SPOT` o `FARGATE`; `migrator` siempre `FARGATE`; `stopTimeout` 30 s, research.md R17), servicios con `deployment_circuit_breaker {rollback=true}` y la etiqueta leída de `/elearning/demo/image_tag` (FR-008, FR-013, FR-018; research.md R11, R15)
- [ ] T043 [US1] Crear `infra/aws/terraform/alb.tf` y el registro `elearning` (CNAME con proxy) en `cloudflare.tf`, ambos con `count` según `encendido`: ALB en 2 subredes, target group único al gateway (`/healthz`), listener 443 con el certificado y regla de Host, 80 → 301 a HTTPS (research.md R3)
- [ ] T044 [US1] Crear el autoescalado en `services.tf`: CPU 60 % en todos y `ALBRequestCountPerTarget` en el gateway; mínimos y topes de data-model.md §3 por nivel (research.md R15)
- [ ] T045 [US1] Implementar en `elearning.sh` las órdenes `secretos` (`lib/secretos.sh`, catálogo de data-model.md §4, solo nombre·prefijo·longitud), `imagenes` (build y push una a una, actualiza `image_tag`), `crear` (💲 con confirmación) y `humo` (`lib/humo.sh`, quickstart §5) hasta que pase T031
- [ ] T046 [US1] Implementar en `elearning.sh` la orden `migrar` (run-task de `migrator`, espera el código de salida, muestra el final del log) y hacer que `crear` deje los servicios en 0 tareas hasta que `migrar` termine bien y luego los suba a su mínimo (FR-020; research.md R16)
- [ ] T047 [US1] Ejecutar `elearning.sh validar` en verde con T029; commit `feat(infra): terraform and CLI for the AWS demo environment`

### 🛑 Puerta de costo y despliegue

- [ ] T048 [US1] Mostrar a la estudiante `elearning.sh costo normal`, `costo carga` y `plan` (número de recursos, costo por día y por mes, cómo destruir todo) y **esperar su aprobación explícita**; guardar la estimación aprobada en `.local-evidencias/013/AAAA-MM-DD-costo.txt`
- [ ] T049 [US1] 🖐 Guiar a la estudiante para crear la **Configuration Rule** de SSL Full (strict) solo para `elearning.kawsayyuyay.site` siguiendo quickstart.md §3.1 (sin tocar el modo SSL de la zona) y esperar su confirmación
- [ ] T050 [US1] 💲 Ejecutar `elearning.sh bootstrap`, `imagenes` (en secuencia), `secretos`, `crear` y `migrar` (los servicios atienden solo después de migrar, FR-020); registrar duración y salida (sin secretos) en `.local-evidencias/013/`
- [ ] T051 [US1] 🖐 Guiar a la estudiante para abrir los correos de confirmación de SES de cada destinatario de la demo y comprobar con `elearning.sh estado` que DKIM está `SUCCESS`
- [ ] T052 [US1] 🖐 Guiar a la estudiante para crear en Cloudflare la regla de caché del catálogo acotada a `http.host eq "elearning.kawsayyuyay.site"` (research.md R12)
- [ ] T053 [US1] Verificar quickstart.md §4 filas HTTPS, SSL por hostname (kawsay responde como antes), HTTP→HTTPS, origen directo, salud ×7, cuenta (correo SES recibido) catálogo (`cf-cache-status: HIT`) y tiempo de carga del inicio desde Perú (< 3 s, SC-006, con las herramientas de red del navegador); capturas en `.local-evidencias/013/capturas/`

**Checkpoint**: MVP en línea. Se puede apagar ya con `terraform apply -var encendido=false` si US2 aún no está lista.

---

## Phase 5: User Story 3 — Flujos críticos en la nube (P1)

**Goal**: compra sandbox, asistente, certificado y paneles funcionan en AWS.

**Independent Test**: `elearning.sh humo` 6/6 y las filas compra, asistente, modelo en imagen, certificado y réplica caída de quickstart.md §4.

Las pruebas de esta historia ya están antes: la prueba de imagen sin red (T032) y la de humo (T031) se hicieron en US1. Aquí se amplía el humo.

### Implementación

- [ ] T054 [US3] Implementar en `elearning.sh` la orden `ingestar` (re-ingesta de los cursos semilla con la imagen de ai-assistant) (research.md R16)
- [ ] T055 [US3] Completar `lib/humo.sh` con compra sandbox (token de Culqi con tarjeta de prueba y llave pública de integración) y pregunta al asistente
- [ ] T056 [US3] 💲 (con el entorno ya aprobado) Ejecutar `ingestar` y luego `humo` hasta 6/6; guardar `.local-evidencias/013/AAAA-MM-DD-humo.json`
- [ ] T057 [US3] 🖐 Guiar a la estudiante en el CulqiPanel (Integración): URL `https://elearning.kawsayyuyay.site/api/purchase/webhooks/payment`, usuario y contraseña (que ella guarda en `.env`); luego `elearning.sh secretos` y redespliegue de purchase
- [ ] T058 [US3] Verificar quickstart.md §4 filas compra (aviso real de Culqi con Basic ⇒ 200), webhook falso (401, sin consulta a Culqi en los logs de CloudWatch), ráfaga (429), asistente, modelo en imagen (forzar nueva tarea), paneles del docente y de la Dirección (inicio de sesión y vista principal), certificado y réplica caída (< 2 min, sesión intacta)
- [ ] T059 [US3] 🖐 Guiar a la estudiante para la regla de límite de peticiones del webhook en Cloudflare (research.md R12), comprobando antes si kawsay ya usa la única regla gratuita; si la usa, documentar en el runbook que el límite lo cumple `limit_req` de nginx (FR-025)

**Checkpoint**: US1 + US3 + US4 verificadas en la nube.

---

## Phase 6: User Story 2 — Apagar, encender, nivel y destruir con costo conocido (P1)

**Goal**: el entorno no queda encendido 24 h; apagar y encender son confiables y medidos.

**Independent Test**: quickstart.md §6, §7 y §9; costo apagado y tiempo de arranque registrados.

### Pruebas primero

- [ ] T060 [P] [US2] Escribir `infra/aws/terraform/tests/encendido.tftest.hcl`: `encendido=false` ⇒ 0 tareas deseadas, autoescalado mínimo 0, sin ALB ni registro `elearning`, RDS y Redis presentes; `apagado_borra_redis=true` ⇒ sin Redis; `capacidad=spot` ⇒ todos los servicios con `FARGATE_SPOT` y `capacidad=on-demand` ⇒ `FARGATE` (migrator siempre `FARGATE`); `nivel=carga` ⇒ réplica RDS, 2 nodos de Redis, mínimos 2 y `DATABASE_REPLICA_URL` con valor (data-model.md `Entorno demo.encendido`, `Entorno demo.nivel`, `Entorno demo.apagado_borra_redis` y «Estados y transiciones»; research.md R7)
- [ ] T061 [P] [US2] Escribir `infra/aws/scripts/tests/apagar_encender.test.sh` con `aws`/`terraform` simulados: idempotencia (apagar dos veces no falla), modo no interactivo `--aprobado`, `destruir` rechazado con código 4 si `GITHUB_ACTIONS=true`, guardia que acepta solo los roles `elearning-github-*` en CI, `encender` exige que exista, `nivel carga` exige encendido, `apagar` pasa antes a `normal`, códigos de salida 2 y 4 (contracts/ops-cli.md)

### Implementación

- [ ] T062 [US2] Implementar en Terraform data-model.md `Entorno demo.encendido`, `Entorno demo.nivel` y `Entorno demo.apagado_borra_redis` en `alb.tf`, `services.tf`, `rds.tf` (réplica con `count`), `redis.tf` y `ssm.tf` (`DATABASE_REPLICA_URL`) hasta que pase T060
- [ ] T063 [US2] Implementar en `elearning.sh` las órdenes `apagar`, `encender`, `nivel`, `capacidad` y `destruir`, el modo `--aprobado` (resumen en `$GITHUB_STEP_SUMMARY` si existe) y el rechazo de `destruir` en GitHub Actions según research.md R7 (detener/arrancar RDS con espera, `apply` con las variables, espera de servicios estables, `humo` al encender, costo diario resultante, listado de recursos con el tag tras destruir) y el aviso de reencendido automático de RDS a los 7 días en `estado`, hasta que pase T061
- [ ] T064 [US2] 💲 Con aprobación: `apagar` → `estado` → `encender`, y `capacidad on-demand` → `capacidad spot`, midiendo el tiempo hasta humo 6/6 (objetivo < 20 min, SC-001a) y confirmando que los datos previos siguen; registrar en `.local-evidencias/013/`
- [ ] T065 [US2] Al día siguiente de un apagado, consultar Cost Explorer filtrando por `Project=elearning-eis` y comparar el costo real (encendido y apagado) con la estimación (SC-003, SC-001b); registrar en `.local-evidencias/013/AAAA-MM-DD-costo.txt`
- [ ] T066 [US2] 💲→0 Después de la sustentación y con aprobación de la estudiante: `elearning.sh destruir`, listar con `resourcegroupstaggingapi` que no quedan recursos con costo del tag (solo Budgets y el bucket del estado), comprobar en Cloudflare que los registros de kawsay, su Worker y la Configuration Rule siguen intactos (SC-002; US2 escenario 3); opcional, si el presupuesto lo permite: `crear` + `migrar` + `humo` para demostrar que es reproducible (US2 escenario 5); registrar en `.local-evidencias/013/AAAA-MM-DD-destruir.txt`

**Checkpoint**: ciclo de vida completo operativo; el entorno puede quedar apagado entre sesiones.

---

## Phase 7: User Story 5 — Publicar versiones sin llaves de larga duración (P2)

**Goal**: despliegue manual desde GitHub con OIDC y reversión automática, y botones de operación (estado, encender, apagar, nivel, capacidad) con aprobación.

**Independent Test**: quickstart.md §8.

- [ ] T067 [P] [US5] Escribir `infra/aws/terraform/tests/github_oidc.tftest.hcl`: el trust de `elearning-github-deploy` exige `environment:demo`, el de `elearning-github-operar` `environment:operar` y el de `elearning-github-lectura` `environment:lectura` (repo `carmen-qs/elearning-eis-unsch`); `operar` tiene los `Deny` de research.md R18 y no puede borrar el bucket del estado ni el proveedor OIDC; la política de `deploy` no incluye acciones de creación de infraestructura (`ec2:Create*`, `rds:Create*`, `elasticloadbalancing:Create*`, `iam:Create*`) (FR-032, FR-034)
- [ ] T068 [US5] Crear `infra/aws/terraform/github-oidc.tf` (proveedor OIDC + roles `elearning-github-deploy` de research.md R11 y `elearning-github-operar`/`elearning-github-lectura` de research.md R18) hasta que pase T067
- [ ] T069 [US5] Crear `.github/workflows/deploy.yml` según contracts/ops-cli.md «Workflow de GitHub» (guardia de entorno encendido, matriz `max-parallel: 2`, migrator, nuevas revisiones, `wait services-stable`, salud ×7; nunca `terraform`)
- [ ] T070 [US5] Crear `.github/workflows/operar.yml` según contracts/ops-cli.md «Workflow de GitHub `operar.yml`» (entradas `accion`/`valor`, environments `lectura` y `operar`, `concurrency: elearning-demo`, instala Terraform fijado, ejecuta `elearning.sh <accion> [valor] --aprobado`, resumen con el costo diario resultante; sin disparadores automáticos ni `destruir`) (FR-032a)
- [ ] T071 [US5] 🖐 Guiar a la estudiante para crear en GitHub los environments `demo` y `operar` (ella como revisora obligatoria) y `lectura` (sin revisión), con las variables `AWS_ROLE_ARN` de cada rol (no son secretos) y el secreto de environment `CLOUDFLARE_DNS_API_TOKEN` en `operar`, que pega ella en la interfaz de GitHub
- [ ] T072 [US5] 💲 Tras el push autorizado por la estudiante: lanzar `deploy.yml` con un cambio visible (entorno encendido ⇒ nueva versión; entorno apagado ⇒ falla con el mensaje); probar la reversión con una imagen que falla la salud; verificar que no hay llaves de AWS en los secretos del repo
- [ ] T073 [US5] 💲 Con aprobación: lanzar `operar.yml` con `estado` (sin aprobación), `apagar` y `encender` (aprobando en GitHub) y `capacidad on-demand`/`spot`; comprobar el resumen con el costo y que no hay un segundo flujo en paralelo; registrar capturas en `.local-evidencias/013/capturas/`

---

## Phase 8: User Story 6 — Runbook y evidencias (P3)

**Goal**: cualquier miembro del equipo opera el entorno solo con el runbook.

- [ ] T074 [P] [US6] Escribir `docs/runbook-despliegue.md` en español: requisitos, costo (tabla R8), crear, **Configuration Rule de SSL por hostname** (pasos de quickstart §3.1), SES (confirmaciones, solicitud de acceso de producción con el texto propuesto y el plan B, FR-019c), reglas de caché y límite, CulqiPanel, verificar, desplegar versiones, apagar/encender (límite de 7 días de RDS), nivel carga, destruir, renovar el token DNS (90 días) y las llaves de Culqi, problemas comunes (bucle de 301, 429 de Groq, DKIM pendiente)
- [ ] T075 [P] [US6] Escribir `docs/adr/ADR-022-despliegue-aws-cloudflare-demo.md`: decisiones R1–R16 y desviaciones frente a la propuesta (sin réplica en nivel normal, una zona, SSM en vez de Secrets Manager, SSL por hostname) con su costo
- [ ] T076 [US6] Actualizar `docs/roadmap-specs.md` (estado de 013) y `infra/README.md` (enlace a `infra/aws/`)
- [ ] T077 [US6] 🖐 La estudiante abre una terminal nueva de WSL y, sin ayuda de la sesión del asistente, sigue solo `docs/runbook-despliegue.md`: `estado` → `encender` → `humo` en verde → `apagar`; anota cada duda o paso faltante en `.local-evidencias/013/AAAA-MM-DD-prueba-runbook.md` y luego se corrige el runbook (SC-010)
- [ ] T078 [US6] Revisar que `.local-evidencias/013/` contiene costo aprobado, humo, ciclo apagar/encender, capturas y costo real, y que nada de eso está en git (`git status --ignored`)

---

## Phase 9: Polish y cierre

- [ ] T079 [P] Escanear secretos en el repo y en las imágenes publicadas (p. ej. `gitleaks` en el repo y `docker history`/`grep` de variables en las imágenes) y buscar `authorization` y prefijos de llaves en CloudWatch Logs (SC-008)
- [ ] T080 [P] Ejecutar `pnpm lint`, `pnpm typecheck`, `pnpm test` y `elearning.sh validar` en verde
- [ ] T081 Verificar SC-004: listar con `resourcegroupstaggingapi` y comprobar que todo recurso tiene los dos tags
- [ ] T082 Recorrer quickstart.md completo y marcar resultados; luego `elearning.sh apagar` y confirmar costo apagado
- [ ] T083 Preparar commits finales (inglés, Conventional Commits) y **avisar a la estudiante antes de push o PR**

---

## Dependencies & Execution Order

- **Setup (F1)** → **Foundational (F2)** → todas las historias.
- **US4 (F3)** solo depende de F2 y va antes de US1 para que la primera imagen de purchase ya lo incluya.
- **US1 (F4)** depende de F2 (y de T027 para el gateway). Dentro de US1: pruebas T029–T032 → código, imágenes y Terraform T033–T047 → **T048 (aprobación)** → T049 (regla SSL, antes de crear) → T050 (crear y migrar; los servicios atienden solo después de migrar) → T051–T053.
- **US3 (F5)** depende de US1 en línea.
- **US2 (F6)**: T060–T063 pueden escribirse en paralelo con US1/US3 (sin costo); T064–T065 requieren el entorno creado; T066 (destruir) va después de la sustentación.
- **US5 (F7)** depende de US1 en línea y de un push autorizado.
- **US6 (F8)** puede avanzar en paralelo; T077 (prueba del runbook por la estudiante en una terminal nueva) requiere el runbook (T074) y el entorno creado; se cierra al final con los datos reales.
- **Polish (F9)** al final.

## Parallel Examples

- F2: T006, T007 y T008 a la vez; luego T013, T014 y T015 a la vez.
- US4: T021, T022 y T023 a la vez; T026 y T027 a la vez.
- US1: T029, T030, T031 y T032 a la vez; T034 y T035 a la vez (los Dockerfiles; los **builds** siguen en secuencia); T038–T041 a la vez.
- US2: T060 y T061 en paralelo con las fases de US1.

## Implementation Strategy

1. **Sin costo primero**: F1, F2, US4 y todo el código y Terraform de US1 y US2 (T001–T047, T060–T063), validado con pruebas y mocks.
2. **Una sola puerta de costo (T048)** con la tabla completa; tras el sí: regla SSL → crear → verificar el MVP (US1).
3. Completar US3 en la nube y medir el ciclo apagar/encender (US2); apagar al final de cada sesión.
4. CI/CD (US5) solo cuando la estudiante autorice el push.
5. Tras la sustentación: destruir (T066) con aprobación.
6. Runbook, ADR, prueba del runbook por la estudiante (T077) y evidencias (US6); cerrar apagado.

# Contrato: CLI de operación `infra/aws/scripts/elearning.sh`

Único punto de entrada para operar el entorno desde WSL. Bash, sin dependencias fuera de `aws`, `terraform`,
`docker` (WSL), `python3` (en lugar de `jq`) y `curl`. Mensajes en español.

## Reglas comunes (todas las órdenes)

1. Fuerza `AWS_PROFILE=elearning`, `AWS_REGION=us-east-1`, `AWS_PAGER=""`.
2. **Guardia de identidad**: `aws sts get-caller-identity` debe devolver `…:user/elearning-deployer` (en GitHub
   Actions: `assumed-role/elearning-github-{operar,lectura,deploy}/…`); si no, sale con código 3 y «Identidad AWS no permitida: se esperaba elearning-deployer (perfil elearning)». Nunca usa `default`.
3. Lee `.env` solo para los valores que necesita; **nunca imprime** valores secretos (solo `prefijo(4)` y longitud).
4. Exporta `CLOUDFLARE_API_TOKEN` a partir de `CLOUDFLARE_DNS_API_TOKEN` **solo** en el entorno del proceso de
   Terraform.
5. Toda orden que crea, cambia o destruye recursos con costo muestra antes el resumen y la estimación (R8) y pide
   escribir `si` (o `--aprobado` explícito); sin eso sale con código 2 sin cambiar nada.
6. Escribe un registro de la operación en `.local-evidencias/013/` (sin secretos).
7. Códigos de salida: 0 ok · 1 error · 2 cancelado por la usuaria · 3 identidad no permitida · 4 estado incompatible.

## Órdenes

| Orden | Hace | Costo | Duración esperada |
|---|---|---|---|
| `validar` | `terraform fmt -check`, `validate`, `tflint`, `terraform test` (mocks) y `shellcheck`; no toca la nube | 0 | 1–2 min |
| `costo [normal\|carga]` | Imprime la tabla de R8 (encendido normal, carga, apagado, 8 días) con los tamaños configurados; no cambia nada | 0 | segundos |
| `bootstrap` | Crea el bucket S3 del estado (una vez) | céntimos/mes | 1 min |
| `plan` | `terraform plan` + costo; no cambia nada | 0 | 1–2 min |
| `secretos` | Carga en SSM los parámetros `env` desde `.env` (data-model §4); muestra nombre·prefijo·longitud | 0 | 1 min |
| `imagenes [nombre…]` | Construye **una a una** las imágenes y las sube a ECR con la etiqueta del commit; actualiza `/elearning/demo/image_tag` | ECR céntimos | 20–40 min la primera vez |
| `crear` | `terraform apply` con `encendido=true`, `nivel=normal` (pide aprobación) | ver R8 | 20–30 min |
| `migrar` | Ejecuta la tarea `migrator` y espera el código de salida | segundos de Fargate | 2–4 min |
| `ingestar` | Ejecuta la re-ingesta de transcripciones de los cursos semilla | segundos de Fargate | 2–5 min |
| `humo` | Prueba de humo (quickstart §5); guarda JSON en `.local-evidencias/013/` | 0 | 2–3 min |
| `estado` | Muestra encendido/apagado, nivel, tareas por servicio, estado de RDS (y aviso si AWS la reencendió), etiqueta vigente y costo diario actual | 0 | segundos |
| `apagar` | `apply encendido=false` + detener RDS (R7) | baja a ≈ 0,50/día | 8–12 min |
| `encender` | Arranca RDS, `apply encendido=true`, espera estabilidad, `humo` | sube a ≈ 6,80/día | 10–15 min |
| `nivel carga\|normal` | Cambia el nivel (réplicas, mínimos) | ver R8 | 10–15 min |
| `capacidad spot\|on-demand` | Cambia la capacidad de los servicios (redespliegue) | Spot ≈ 4,23/día, on-demand ≈ 6,79/día (normal) | 3–5 min |
| `destruir` | `terraform destroy` completo, luego lista recursos con el tag que sigan existiendo | 0 al terminar | 15–20 min |

## Variables de Terraform expuestas (`infra/aws/terraform/variables.tf`)

| Variable | Tipo | Defecto | Validación |
|---|---|---|---|
| `encendido` | bool | `true` | — |
| `nivel` | string | `"normal"` | `normal` o `carga` |
| `apagado_borra_redis` | bool | `false` | — |
| `capacidad` | string | `"spot"` | `spot` o `on-demand` |
| `dominio` | string | `"kawsayyuyay.site"` | — |
| `subdominio` | string | `"elearning"` | solo `elearning` (protege la zona) |
| `ses_destinatarios_demo` | list(string) | `[]` | correos válidos; vienen de `demo.auto.tfvars` (ignorado por git) |
| `github_repo` | string | `"carmen-qs/elearning-eis-unsch"` | — |
| `log_retention_days` | number | `3` | ≤ 7 |
| `cuenta_aws_permitida` | string | (sin defecto, en tfvars local) | 12 dígitos; `allowed_account_ids` |

## Salidas de Terraform (`outputs.tf`)

`url_publica`, `alb_dns` (vacío si apagado), `ecr_repos`, `cluster`, `rds_id`, `redis_endpoint`,
`ses_estado_dkim`, `rol_github_arn`, `migrator_task_definition`. Ninguna salida contiene secretos (las sensibles se
marcan `sensitive = true` y no se imprimen).

## Workflow de GitHub `operar.yml` (botones en *Actions*)

- Disparo: `workflow_dispatch` con `accion` (`estado|encender|apagar|nivel|capacidad`) y `valor`
  (`normal|carga|spot|on-demand`, según la acción).
- `estado`: environment `lectura` (sin aprobación), rol `elearning-github-lectura`.
- Resto: environment `operar` con la estudiante como revisora obligatoria, rol `elearning-github-operar`, secreto
  de environment `CLOUDFLARE_DNS_API_TOKEN`. Ejecuta `elearning.sh <accion> [valor] --aprobado` y escribe el
  resultado y el costo diario resultante en `$GITHUB_STEP_SUMMARY`.
- `concurrency: elearning-demo` (una operación a la vez). Sin disparadores automáticos.
- `destruir` no existe aquí; el CLI lo rechaza con código 4 si `GITHUB_ACTIONS=true`.
- Guardia de identidad en CI: el ARN debe ser `assumed-role/elearning-github-operar/…` o `…-lectura/…`.

## Workflow de GitHub `deploy.yml`

- Disparo: `workflow_dispatch` (entrada `ref`), environment `demo` con revisor obligatorio (la estudiante).
- Autenticación: `aws-actions/configure-aws-credentials` con `role-to-assume` = `rol_github_arn` (OIDC).
- Pasos (un solo job, para que la aprobación del environment se pida una vez): guardia de entorno encendido
  (`elearning.sh comprobar-encendido`: configuración encendida y RDS `available`; si no, falla: «El entorno está
  apagado: ejecuta `elearning.sh encender` antes de desplegar») → `elearning.sh imagenes` (build/push **en
  secuencia**, omite las que ya existen) → `elearning.sh desplegar <sha>` (`migrar`, nuevas revisiones de tareas,
  `update-service`, `wait services-stable`) → `elearning.sh humo` (en GitHub sin el flujo de inicio de sesión).
- Nunca ejecuta `terraform`.

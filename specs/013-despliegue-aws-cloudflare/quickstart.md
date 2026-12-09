# Quickstart: validar el despliegue (spec 013)

Guía de validación de extremo a extremo. Los pasos con 💲 generan costo y **solo se ejecutan con aprobación
explícita** de la estudiante. El detalle operativo completo vive en `docs/runbook-despliegue.md` (entregable de esta
spec). Comandos: [contracts/ops-cli.md](contracts/ops-cli.md).

## 0. Requisitos previos (sin costo)

```bash
aws sts get-caller-identity --profile elearning --no-cli-pager   # Arn …:user/elearning-deployer
terraform version                                                 # ≥ 1.10
docker info --format '{{.OperatingSystem}}'                       # Docker dentro de WSL
```

- `.env` con todas las variables `env` de [data-model.md §4](data-model.md) y `CLOUDFLARE_DNS_API_TOKEN`.
- `infra/aws/terraform/demo.auto.tfvars` (copiado del `.example`) con `cuenta_aws_permitida` y
  `ses_destinatarios_demo`.

## 1. Pruebas locales (sin costo)

```bash
pnpm --filter @eis/purchase test        # Basic Auth del webhook: tabla de contracts/webhook-basic-auth.md
pnpm --filter @eis/notification-worker test   # adaptador SES con cliente falso
pnpm --filter @eis/shared test          # redact del logger
infra/aws/scripts/elearning.sh validar  # fmt, validate, tflint, terraform test (mocks), shellcheck
```

Esperado: todo en verde; `terraform test` confirma tags, nombres de DNS permitidos, `encendido=false` sin ALB ni
tareas, nivel `carga` con réplicas.

## 2. Estimación y plan (sin costo)

```bash
infra/aws/scripts/elearning.sh costo normal
infra/aws/scripts/elearning.sh costo carga
infra/aws/scripts/elearning.sh plan
```

Esperado: tabla con encendido normal ≈ US$ 6,80/día, carga ≈ US$ 13/día, apagado ≈ US$ 0,50/día y el ejemplo de 8
días; `plan` lista los recursos a crear, todos con prefijo `elearning-demo-`.

## 3. Crear 💲

### 3.1 Antes de crear: Configuration Rule de SSL solo para `elearning` (manual, sin costo)

No se cambia el modo SSL de la zona (kawsay queda igual). La regla aplica **SSL Full (strict)** solo al hostname de
la plataforma. Hazla **antes** de `crear`: si la zona estuviera en *Flexible*, sin esta regla habría un bucle de
redirecciones al publicarse el registro `elearning`.

> **Términos**: *SSL Full (strict)* = Cloudflare se conecta al origen (el balanceador de AWS) por HTTPS y exige que
> su certificado sea válido y corresponda al nombre. *Configuration Rule* = regla que cambia ajustes de Cloudflare
> solo para las peticiones que cumplen una condición (aquí, un hostname).

1. Entra a <https://dash.cloudflare.com>, elige tu cuenta y la zona **kawsayyuyay.site**.
2. Menú izquierdo: **Rules** → **Overview** → botón **Create rule** → **Configuration Rule**
   (en algunas versiones del panel: **Rules → Configuration Rules → Create rule**).
3. **Rule name**: `elearning - SSL Full strict`.
4. **If incoming requests match…**: elige **Custom filter expression** y arma la condición:
   - **Field**: `Hostname` · **Operator**: `equals` · **Value**: `elearning.kawsayyuyay.site`
   - En **Expression Preview** debe verse exactamente: `(http.host eq "elearning.kawsayyuyay.site")`
5. **Then the settings are…**: en **SSL** pulsa **+ Add** y elige **Full (strict)**. No agregues ningún otro ajuste.
6. **Place at**: deja **Last** (no cambia el orden de reglas existentes).
7. Pulsa **Deploy**. La regla queda en la lista con estado **Active**.
8. No toques **SSL/TLS → Overview** (el modo de la zona) ni otras reglas.

Verificación (después de `crear`, §4): `curl -sI https://elearning.kawsayyuyay.site` responde 200 o 307 (no 52x ni
bucle de 301), y `curl -sI https://kawsayyuyay.site` responde igual que antes de empezar. Toma captura de la regla
para `.local-evidencias/013/capturas/`.

### 3.2 Crear la infraestructura

```bash
infra/aws/scripts/elearning.sh bootstrap   # bucket del estado (céntimos)
infra/aws/scripts/elearning.sh imagenes    # una imagen a la vez
infra/aws/scripts/elearning.sh secretos
infra/aws/scripts/elearning.sh crear       # pide "si" tras mostrar el costo
infra/aws/scripts/elearning.sh migrar
infra/aws/scripts/elearning.sh ingestar
```

Pasos manuales guiados después de crear (runbook): abrir los correos de confirmación de SES de cada destinatario; en
Cloudflare, reglas de límite (webhook) y de caché (catálogo), ambas acotadas a `http.host eq
"elearning.kawsayyuyay.site"`; en el CulqiPanel, URL del webhook y usuario/contraseña. El modo SSL de la zona no se
toca.

## 4. Verificación funcional (US1, US3, US4)

| Prueba | Cómo | Esperado |
|---|---|---|
| HTTPS | abrir `https://elearning.kawsayyuyay.site` (navegador y móvil) | candado válido, inicio carga < 3 s |
| SSL por hostname | en el panel, la Configuration Rule activa; `curl -sI https://kawsayyuyay.site` | kawsay responde como antes |
| HTTP → HTTPS | `curl -sI http://elearning.kawsayyuyay.site` | 301 a `https://` |
| Origen directo | `curl -skI https://<alb_dns>` desde WSL | sin respuesta (SG solo Cloudflare) |
| Host ajeno | `curl -sk -H 'Host: otro' https://<alb_dns>` (desde IP de Cloudflare no es posible) | 404 fijo (prueba de `terraform test`) |
| Salud | `curl -s https://elearning.kawsayyuyay.site/api/<svc>/health` × 7 | 200 en todos |
| Cuenta | registro con correo verificado en SES → correo recibido → verificar → login | sesión válida |
| Catálogo | recorrer catálogo y detalle 2 veces | 2.ª respuesta con `cf-cache-status: HIT` |
| Compra | tarjeta de prueba de Culqi | un solo cargo; curso en «Mis cursos»; webhook 200 |
| Webhook falso | `curl -X POST …/webhooks/payment` sin credenciales | 401; log sin cabecera; 0 consultas a Culqi |
| Ráfaga webhook | 30 peticiones en 5 s | 429 (nginx) o bloqueo del borde |
| Asistente | pregunta sobre una clase semilla | respuesta en español con `[mm:ss]` |
| Modelo en imagen | `aws ecs update-service --force-new-deployment` en ai-assistant y preguntar | responde; log sin descarga del modelo |
| Certificado | completar curso semilla → descargar PDF → verificar código | válido tras reemplazar la tarea |
| Réplica caída | `aws ecs stop-task` en catalog | sesión intacta; nueva tarea < 2 min |

## 5. Prueba de humo automática

```bash
infra/aws/scripts/elearning.sh humo
```

Comprueba: certificado y HTTPS, salud de los 7 servicios, registro + login (con un correo verificado de la lista de
demo), catálogo, compra sandbox (Culqi en modo integración, tarjeta de prueba) y una pregunta al asistente. Guarda
`.local-evidencias/013/AAAA-MM-DD-humo.json`. Esperado: 6/6 en verde.

## 6. Apagar y encender (US2) 💲

```bash
infra/aws/scripts/elearning.sh apagar     # muestra costo apagado ≈ US$ 0,50/día
infra/aws/scripts/elearning.sh estado     # APAGADO; RDS stopped; 0 tareas; sin ALB
infra/aws/scripts/elearning.sh encender   # medir el tiempo: objetivo < 20 min; humo 6/6
```

Esperado: tras encender, los usuarios, compras y certificados creados antes siguen ahí; ejecutar `apagar` dos veces
seguidas no falla.

## 7. Nivel carga (solo para la spec 014) 💲

```bash
infra/aws/scripts/elearning.sh nivel carga    # réplica RDS + 2 tareas mínimas
infra/aws/scripts/elearning.sh nivel normal
```

## 8. CI/CD (US5)

Lanzar `deploy.yml` en GitHub con el entorno encendido → nueva etiqueta en servicios, humo en verde. Con el entorno
apagado → falla con el mensaje de entorno apagado. En *Settings → Secrets* no hay llaves de AWS.

## 9. Destruir 💲 → 0

```bash
infra/aws/scripts/elearning.sh destruir
aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=elearning-eis \
  --profile elearning --no-cli-pager
```

Esperado: solo quedan el presupuesto de Budgets y el bucket del estado; los registros de kawsay y su Worker siguen
intactos en Cloudflare.

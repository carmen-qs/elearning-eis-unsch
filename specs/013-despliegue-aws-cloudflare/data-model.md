# Data Model: Despliegue en AWS y Cloudflare (spec 013)

Esta spec no cambia esquemas de base de datos. Sus "entidades" son el entorno, su configuración y sus secretos.

## 1. Entorno demo

Identificado por los tags `Project=elearning-eis`, `Environment=demo` y el prefijo `elearning-demo-`.

| Campo | Valores | Origen |
|---|---|---|
| `encendido` | `true` / `false` | variable de Terraform (`elearning.sh encender/apagar`) |
| `nivel` | `normal` / `carga` | variable de Terraform (`elearning.sh nivel carga`) |
| `capacidad` | `spot` (defecto) / `on-demand` | variable de Terraform (`elearning.sh capacidad on-demand`); `migrator` siempre on-demand |
| `apagado_borra_redis` | `false` (defecto) / `true` | variable de Terraform |
| `image_tag` | SHA corto del commit | parámetro SSM `/elearning/demo/image_tag` |
| costo estimado | US$/día por estado | `elearning.sh costo` (research R8) |

### Estados y transiciones

```text
           crear (aprobado)                apagar
(no existe) ──────────────▶ ENCENDIDO ───────────────▶ APAGADO
     ▲                      │   ▲   ▲                    │   │
     │                      │   │   └──── encender ──────┘   │ (AWS reenciende RDS a los 7 días:
     │        destruir      │   └ nivel normal ⇄ carga       │  vuelve a cobrar la instancia;
     └──────────────────────┴────────────────────────────────┘  `apagar` de nuevo es seguro)
```

| Estado | Recursos activos | Costo/día (R8) |
|---|---|---|
| ENCENDIDO normal | todo; 1 tarea mínima por servicio | ≈ 4,23 Spot · 6,79 on-demand |
| ENCENDIDO carga | + réplica RDS, réplica Redis, 2 tareas mínimas | ≈ 8,34 Spot · 13,88 on-demand (+ picos; incluye PgBouncer de la réplica) |
| APAGADO | RDS detenida, Redis, VPC, ECR, SSM, ACM, SES, Cloud Map, IAM | ≈ 0,50 (≈ 0,11 sin Redis) |
| (no existe) | bucket del estado de Terraform, Budgets | ≈ 0 |

Reglas: `encender` exige que el entorno exista; `nivel carga` exige `encendido=true`; `apagar` pasa antes a nivel
`normal` (borra réplicas). Todas las transiciones son idempotentes.

## 2. Recursos por componente

| Componente | Recurso | Nivel normal | Nivel carga | Apagado |
|---|---|---|---|---|
| Red | VPC `10.40.0.0/16`, 2 subredes públicas (us-east-1a/b), IGW, SG | sí | sí | sí (gratis) |
| Entrada | ALB, listeners 80/443, 1 target group (gateway) | sí | sí | **no** |
| Certificado | ACM `elearning.kawsayyuyay.site` | sí | sí | sí (gratis) |
| Cómputo | clúster ECS `elearning-demo`, 10 servicios | min 1 | min 2 | desired 0 |
| Descubrimiento | Cloud Map `elearning.internal` | sí | sí | sí |
| Base | RDS `elearning-demo-pg` t4g.micro | sí | + réplica | detenida |
| Redis | ElastiCache `elearning-demo-redis` t4g.micro | 1 nodo | 2 nodos | 1 nodo (o borrado) |
| Imágenes | ECR `elearning/*` (11 repos) | sí | sí | sí |
| Secretos | SSM `/elearning/demo/**` | sí | sí | sí |
| Correo | SES identidad dominio + correos demo | sí | sí | sí |
| CI | OIDC + rol `elearning-github-deploy` | sí | sí | sí |
| Registros | CloudWatch Logs `/elearning/demo/*` (3 días) | sí | sí | sí |
| DNS (Cloudflare) | `elearning` CNAME proxy → ALB | sí | sí | **no** |
| DNS (Cloudflare) | validación ACM, 3 DKIM, MX+TXT `bounce.elearning` | sí | sí | sí |

## 3. Contenedores (servicios ECS)

| Servicio | Imagen ECR | Puerto | Nombre interno | vCPU / MB | ALB | Tope normal / carga |
|---|---|---|---|---|---|---|
| web | `elearning/web` | 3000 | `web.elearning.internal` | 0,25 / 512 | vía gateway | 3 / 4 |
| gateway | `elearning/gateway` | 80 | `gateway.elearning.internal` | 0,25 / 512 | único destino | 3 / 4 |
| pgbouncer | `elearning/pgbouncer` | 6432 | `pgbouncer.elearning.internal` | 0,25 / 512 | no | 2 / 2 |
| auth | `elearning/auth` | 3001 | `auth.elearning.internal` | 0,5 / 1024 | vía gateway | 3 / 4 |
| catalog | `elearning/catalog` | 3002 | `catalog.elearning.internal` | 0,25 / 512 | vía gateway | 3 / 4 |
| purchase | `elearning/purchase` | 3003 | `purchase.elearning.internal` | 0,25 / 512 | vía gateway | 3 / 4 |
| progress | `elearning/progress` | 3004 | `progress.elearning.internal` | 0,25 / 512 | vía gateway | 3 / 4 |
| certificate | `elearning/certificate` | 3005 | `certificate.elearning.internal` | 0,25 / 512 | vía gateway | 3 / 4 |
| ai-assistant | `elearning/ai-assistant` | 3006 | `ai-assistant.elearning.internal` | 0,5 / 2048 | vía gateway | 2 / 2 |
| notification-worker | `elearning/notification-worker` | 3007 | — | 0,25 / 512 | no | 2 / 2 |
| migrator (tarea de una vez) | `elearning/migrator` | — | — | 0,5 / 1024 | no | — |

Cada definición de tarea: `awslogs`, `secrets` desde SSM, `healthCheck` `GET /health`, usuario no root,
`readonlyRootFilesystem` donde la imagen lo permita, rol de ejecución (leer SSM y ECR) y rol de tarea propio
(solo notification-worker con `ses:SendEmail`).

## 4. Catálogo de configuración y secretos

Parámetros SSM `SecureString` planos bajo `/elearning/demo/secretos/<VARIABLE>`; qué servicio usa cada uno lo fija
la definición de tarea (columna «Servicios»). **Origen**: `env` = lo carga `elearning.sh secretos` desde `.env` local; `tf` = lo genera Terraform;
`cfg` = valor no secreto en la definición de tarea.

| Variable | Servicios | Origen | Notas |
|---|---|---|---|
| `DATABASE_URL` (→ PgBouncer) | todos los de datos | tf | contraseña `random_password` |
| `DIRECT_URL` (→ RDS) | migrator | tf | solo migraciones |
| `DATABASE_REPLICA_URL` | auth, catalog | tf | solo nivel carga (vía `pgbouncer-replica`); no existe en normal |
| `REDIS_URL` | todos | cfg | endpoint privado de ElastiCache |
| `JWT_KEY_ID`, `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` | auth | env | par de demo distinto del local, recomendado |
| `INTERNAL_API_TOKEN` | auth, catalog, purchase, progress, ai-assistant | tf | |
| `SEED_DIRECTOR_NAME/EMAIL/PASSWORD` | auth | env | correo verificado en SES |
| `CULQI_PUBLIC_KEY`, `CULQI_SECRET_KEY` | purchase (pública también web) | env | integración |
| `CULQI_WEBHOOK_USER`, `CULQI_WEBHOOK_PASSWORD` | purchase | env | opcionales (FR-026) |
| `CLOUDFLARE_STREAM_CUSTOMER_CODE/KEY_ID/PRIVATE_KEY` | progress | env | |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_WEBHOOK_SECRET` | ai-assistant | env | token de **Stream** |
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` | ai-assistant | env | Groq |
| `PUBLIC_WEB_URL`, `PUBLIC_BASE_URL` | auth, catalog, certificate, notification-worker | cfg | `https://elearning.kawsayyuyay.site` |
| `COOKIE_SECURE=true`, `TRUSTED_PROXY_HOPS=1` | auth | cfg | |
| `EMAIL_SENDER=ses`, `SES_REGION`, `MAIL_FROM` | notification-worker | cfg | |
| `PAYMENT_GATEWAY=culqi`, `VIDEO_SIGNER`, `EMBEDDING_PROVIDER`, `LLM_PROVIDER`, … | según servicio | cfg | valores reales |
| `ALLOW_FAKE_*` | todos | cfg | **ausentes** (FR-018) |
| `PDF_STORAGE=database` | certificate | cfg | DA-004 |
| `EMBEDDING_CACHE_DIR=/models` | ai-assistant | cfg | modelo en la imagen |
| `GATEWAY_INTERNAL_URL` | web | cfg | `http://gateway.elearning.internal` |

`CLOUDFLARE_DNS_API_TOKEN` **no** va a SSM: solo lo usa Terraform en la máquina de la estudiante.

Validaciones de `elearning.sh secretos`: cada variable requerida existe y no está vacía en `.env`; muestra
`nombre · prefijo(4) · longitud`; nunca el valor; falla si alguna requerida falta.

## 5. Credenciales del webhook de Culqi

| Campo | Regla |
|---|---|
| usuario | opcional; 1–128 caracteres imprimibles sin `:` |
| contraseña | opcional; ≥ 16 caracteres recomendados |
| coherencia | ambos vacíos (desactivado) o ambos con valor; uno solo ⇒ error al arrancar |
| ambientes | Integración y Producción de Culqi con pares distintos |

## 6. Evidencia de despliegue (local, `.local-evidencias/013/`)

| Archivo | Contenido |
|---|---|
| `AAAA-MM-DD-humo.json` | resultado por flujo (ok/falla, ms), `image_tag`, nivel |
| `AAAA-MM-DD-costo.txt` | estimación aprobada y, luego, costo real de Cost Explorer |
| `capturas/` | candado HTTPS, compra sandbox, respuesta del asistente, correo SES recibido |
| `AAAA-MM-DD-destruir.txt` | listado de recursos con el tag tras destruir (debe estar vacío de costo) |

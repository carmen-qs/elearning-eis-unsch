# Infraestructura

Postgres 16 + pgvector, PgBouncer (modo transacción), Redis 7 y nginx como gateway
(`/api/<servicio>`). Ver el [README raíz](../README.md) para levantar el proyecto.
El despliegue en AWS está en [`aws/`](aws/README.md).

## Servicios

- [`services/auth`](../services/auth/README.md): cuentas, sesiones y JWKS.
- [`services/catalog`](../services/catalog/README.md): catálogo de cursos. Es la parte más consultada:
  lectura pública con caché Redis y cabeceras para el borde; la regla de Cloudflare y las URLs
  canónicas están en su README.

## Gateway: conexiones persistentes y capacidad

Las rutas de API (`auth`, `catalog`) usan `proxy_params_api.conf` (sin `Connection: upgrade`) y
`upstream … { keepalive }`: nginx reutiliza las conexiones a los servicios en lugar de abrir una por
petición, que con miles de visitantes agotaba los puertos efímeros (502). `nginx.conf` sube
`worker_connections` a 8 192. Las demás rutas (el web) conservan `proxy_params.conf` por el
WebSocket. Medición y hallazgo en [`tests/load/README.md`](../tests/load/README.md).

## IP real del cliente (seguridad)

Varias funciones dependen de la IP del cliente: bloqueo por IP tras intentos fallidos (US5),
límite de reenvíos de correo, historial de sesiones, detección de acceso sospechoso (US6) y
auditoría. **Si el cliente pudiera falsificarla, todas se evadirían**, así que se aplican tres reglas:

1. **nginx sobrescribe** `X-Forwarded-For` y `X-Real-IP` con la IP de la conexión (`$remote_addr`).
   Nunca usa `$proxy_add_x_forwarded_for`, que conservaría lo que envíe el cliente
   (`infra/nginx/proxy_params.conf`).
2. **Los servicios solo confían en los saltos conocidos**: `TRUSTED_PROXY_HOPS` (por defecto `1`,
   solo nginx). Con `0` se ignora la cabecera y se usa la IP de la conexión.
3. **El servicio valida el valor**: si no es una IP válida se usa `0.0.0.0` y nunca se escribe
   texto arbitrario en Redis, PostgreSQL ni los logs de auditoría.

### Desarrollo

Cliente → nginx → servicio. nginx recibe la conexión directa del cliente, escribe su IP en
`X-Forwarded-For` y el servicio confía en 1 salto: `TRUSTED_PROXY_HOPS=1`.

### Producción (Cloudflare + ALB)

Cliente → **Cloudflare** → **ALB** → **nginx** → servicio. En la conexión que llega a nginx la
dirección es la del ALB, no la del cliente, y la IP real viene en la cabecera
**`CF-Connecting-IP`** que añade Cloudflare. Se resuelve en nginx con el módulo `realip`, de modo
que `$remote_addr` pase a ser la IP real y el resto de la cadena no cambie:

```nginx
# Solo se acepta CF-Connecting-IP de conexiones que vienen del ALB (subred privada de la VPC).
set_real_ip_from 10.0.0.0/16;          # rangos del ALB: ajustar a la VPC
real_ip_header   CF-Connecting-IP;
real_ip_recursive off;
```

- Con esto nginx sigue sobrescribiendo `X-Forwarded-For` con `$remote_addr` (ahora la IP real), y
  los servicios mantienen **`TRUSTED_PROXY_HOPS=1`**.
- El ALB debe aceptar tráfico **solo de los rangos de IP de Cloudflare** (grupo de seguridad o regla
  WAF). Si no, cualquiera podría enviar un `CF-Connecting-IP` falso directamente al ALB.
- Si **no** hay nginx y el ALB habla directo con el servicio, `X-Forwarded-For` llega como
  `<falsificable>, <IP real>, <IP de Cloudflare>`: confiar en **2 saltos** (`TRUSTED_PROXY_HOPS=2`)
  para tomar la IP real y descartar lo que haya puesto el cliente.
- Cada salto adicional de confianza (otro balanceador, CDN) suma 1 a `TRUSTED_PROXY_HOPS`. Confiar
  en más saltos de los que existen vuelve a permitir la falsificación.

## purchase

El gateway enruta `/api/purchase/` al servicio `purchase` (puerto 3003) con conexiones persistentes, igual que auth y catalog. Con el perfil `apps`, `PAYMENT_GATEWAY=fake` y `ALLOW_FAKE_GATEWAY=true` son los valores de desarrollo; para Culqi en modo integración define las llaves solo en tu `.env` local.

## Prueba de humo de las imágenes

`infra/scripts/smoke-image.sh <servicio>` construye la imagen de producción del servicio, la arranca
con postgres, pgbouncer y redis, y comprueba que responde `GET /health` (la web, `/ingresar`). Usa un
proyecto Compose propio (`eis-smoke-<servicio>`) y un entorno desechable, así que no toca los datos de
desarrollo; apaga `pnpm infra:up` antes si chocan los puertos. En CI corre como el job `images`
(uno por servicio) y detecta dependencias de ejecución declaradas solo en `devDependencies`, que la
imagen (`pnpm deploy --prod`) no incluye.

## Asistente IA: LLM simulado y modelo persistente

`llm-stub` (perfil opcional) es un LLM simulado compatible con OpenAI para pruebas locales; no se inicia con
un LLM real. El volumen `models` conserva el modelo de embeddings (`/models`) al recrear `ai-assistant`.

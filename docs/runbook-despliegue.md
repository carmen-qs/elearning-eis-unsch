# Runbook: operar la plataforma en AWS

Guía para encender, publicar, apagar y destruir el entorno de <https://elearning.kawsayyuyay.site>. Las decisiones
están en [ADR-022](adr/ADR-022-despliegue-aws-cloudflare-demo.md) (despliegue) y
[ADR-024](adr/ADR-024-video-propio-s3-cloudfront.md) (video).

## Antes de empezar

- Ejecuta todo desde la raíz del repositorio, en WSL, con el perfil de AWS `elearning`. El perfil `default`, el Worker
  y el resto del DNS de la zona son de otro proyecto: no se tocan.
- Necesitas `.env` completo (parte de `.env.example`). Docker solo hace falta para construir imágenes.
- Las órdenes con costo muestran la estimación y piden escribir «si».

```bash
infra/aws/scripts/elearning.sh estado
```

## Costo por día (estimación, us-east-1)

| Estado                               | Spot     | On-demand |
| ------------------------------------ | -------- | --------- |
| Normal                               | US$ 4,24 | US$ 6,80  |
| Carga (réplicas, para pruebas de k6) | US$ 8,35 | US$ 13,89 |
| Apagado (se conservan base y videos) | US$ 0,50 | US$ 0,50  |

`elearning.sh costo [normal|carga]` la vuelve a calcular.

## Uso diario

```bash
infra/aws/scripts/elearning.sh encender
```

```bash
infra/aws/scripts/elearning.sh humo
```

```bash
infra/aws/scripts/elearning.sh apagar
```

- `encender` espera a que los servicios estén estables y termina con la prueba de humo: debe dar 4/4.
- **Apaga siempre con `apagar`**. Si se ponen los servicios en 0 desde la consola de AWS, el sitio responde 503, pero el
  balanceador, la base y Redis se siguen cobrando. `encender` corrige ese estado.
- AWS vuelve a arrancar sola una base detenida a los 7 días. Si el entorno queda apagado más tiempo, ejecuta `apagar`
  otra vez.

## Crear desde cero

1. En Cloudflare, crea la Configuration Rule de SSL Full (strict) solo para `elearning.kawsayyuyay.site`, con los
   pasos de [quickstart §3.1](../specs/013-despliegue-aws-cloudflare/quickstart.md). No cambies el SSL de la zona.
2. Ejecuta, en este orden, `bootstrap`, `crear`, `secretos`, `imagenes`, `migrar` y `encender`. `crear` genera la llave
   de firma de video si falta.
3. Configura el correo y Culqi (siguientes secciones).
4. Opcional: en Cloudflare, crea las reglas de caché del catálogo y de límite del webhook, acotadas a
   `http.host eq "elearning.kawsayyuyay.site"` ([research R12](../specs/013-despliegue-aws-cloudflare/research.md)). Sin la
   segunda, el límite del webhook lo aplica nginx.

## Correo (Amazon SES)

Mientras la cuenta esté en modo de prueba (_sandbox_), **solo reciben correo las direcciones verificadas**. Un alumno
con otra dirección no recibirá el enlace para activar su cuenta.

- Cada destinatario verificado debe abrir el enlace de AWS en 24 horas. Si vence, hay que reenviarlo.
- Para registrar a cualquiera, pide el acceso de producción en la consola de AWS: **SES → Account dashboard →
  Request production access**, tipo transaccional, sitio `https://elearning.kawsayyuyay.site`.

## Pagos (Culqi, modo integración)

En CulqiPanel, registra el webhook `https://elearning.kawsayyuyay.site/api/purchase/webhooks/payment` con el usuario y
la contraseña de `CULQI_WEBHOOK_USER` y `CULQI_WEBHOOK_PASSWORD` de tu `.env`. Si los cambias, ejecuta `secretos` y
vuelve a desplegar `purchase`.

## Publicar una versión

Con los cambios en un commit y Docker encendido:

```bash
infra/aws/scripts/elearning.sh imagenes
```

```bash
infra/aws/scripts/elearning.sh desplegar <sha>
```

`desplegar` migra la base y cambia los servicios a esa etiqueta. Para volver atrás, despliega el sha anterior; las
migraciones no se revierten.

## Video

Los videos están en un bucket privado y solo se ven con una URL firmada de 15 minutos. Comprueba que sin firma se
rechazan (debe responder 403):

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://<dominio-cloudfront>/videos/prueba/video
```

Para cambiar la llave, ejecuta `llave-video --rotar` y después `encender`. Las URLs vigentes dejan de funcionar.

## Prueba de carga

Ver [infra/aws/load/README.md](../infra/aws/load/README.md). Vuelve a `nivel normal` al terminar.

## Destruir

`elearning.sh destruir` borra el entorno, **incluidos la base y los videos**. Solo funciona desde la terminal.

## Problemas comunes

| Síntoma                        | Causa probable y solución                                                    |
| ------------------------------ | ---------------------------------------------------------------------------- |
| 503 en todo el sitio           | Servicios en 0: `estado` y luego `encender`                                  |
| 502 en un servicio al encender | Aún está arrancando; espera unos minutos                                     |
| Redirecciones infinitas        | Falta la Configuration Rule de SSL Full (strict)                             |
| No llega un correo             | Destinatario sin verificar en SES, o cuenta en _sandbox_                     |
| Los subtítulos tardan          | Cuota gratuita de Groq (7 200 s de audio por hora): se reintenta solo        |
| Falla el DNS al aplicar        | Token de Cloudflare vencido: crea otro limitado a la zona y actualiza `.env` |

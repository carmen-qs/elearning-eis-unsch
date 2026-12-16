# Infraestructura del demo en AWS y Cloudflare

Spec: [`specs/013-despliegue-aws-cloudflare/`](../../specs/013-despliegue-aws-cloudflare/). Guía de operación paso a paso:
[`docs/runbook-despliegue.md`](../../docs/runbook-despliegue.md).

La plataforma se publica en `https://elearning.kawsayyuyay.site`. Todo recurso lleva los tags
`Project=elearning-eis` y `Environment=demo`. Solo se opera con el perfil AWS `elearning`; el perfil `default` es de
otro proyecto y el CLI se niega a usarlo.

## Contenido

| Ruta                                 | Qué es                                                                                  |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| `bootstrap/`                         | Bucket S3 del estado de Terraform (se crea una vez y se conserva)                       |
| `terraform/`                         | Infraestructura del entorno (`*.tf`) y sus pruebas con proveedores simulados (`tests/`) |
| `terraform/demo.auto.tfvars.example` | Plantilla de variables locales (copiar a `demo.auto.tfvars`, ignorado por git)          |
| `servicios.json`                     | Tamaño, puerto y topes de cada contenedor (lo usan Terraform y el cálculo de costos)    |
| `precios-us-east-1.json`             | Precios usados por `elearning.sh costo`, con su fecha de consulta                       |
| `scripts/elearning.sh`               | CLI de operación (crear, apagar, encender, costo, humo…)                                |
| `docker/`, `nginx/`                  | Imágenes propias del despliegue (gateway, PgBouncer, migraciones)                       |
| `load/`                              | Prueba de carga con k6                                                                  |

## Herramientas (WSL, sin Docker Desktop)

Instaladas en `~/.local/bin` desde sus publicaciones oficiales, verificando SHA-256 cuando el proyecto lo publica:

| Herramienta | Versión |
| ----------- | ------- |
| Terraform   | 1.17.3  |
| tflint      | 0.66.0  |
| shellcheck  | 0.12.0  |
| AWS CLI     | 2.37    |

Proveedores de Terraform: `hashicorp/aws ~> 6.0`, `cloudflare/cloudflare ~> 5.0`, `hashicorp/random ~> 3.6`
(fijados en `terraform/.terraform.lock.hcl`).

## Uso rápido

```bash
infra/aws/scripts/elearning.sh ayuda
infra/aws/scripts/elearning.sh validar   # sin costo: no toca la nube
infra/aws/scripts/elearning.sh costo     # estimación por día y ejemplo de 8 días
```

Las órdenes que generan costo piden escribir «si» después de mostrar la estimación.

## Video de las clases (spec 015)

Los videos se guardan en un bucket S3 privado (`elearning-demo-videos-<cuenta>`) y se reproducen por CloudFront con
URLs firmadas (`terraform/video.tf`). El navegador sube directo al bucket con URLs prefirmadas por catalog; progress
firma las URLs de reproducción con una llave RSA propia; ai-assistant lee el audio y escribe los subtítulos.

```bash
infra/aws/scripts/elearning.sh llave-video   # sin costo; una vez, antes de «plan» o «crear»
```

- La llave privada va a SSM SecureString (`/elearning/demo/secretos/CLOUDFRONT_PRIVATE_KEY`) y la pública a SSM String
  (`/elearning/demo/video/llave-publica`). Nunca está en el repositorio, en el estado de Terraform ni en pantalla
  (solo prefijo y longitud). `crear` la genera si falta; `--rotar` la reemplaza (pide confirmación).
- Costo: S3 ≈ US$ 0,023 por GB al mes, también con el entorno apagado; CloudFront dentro de su nivel gratuito.
- `destruir` borra el bucket con sus videos (`force_destroy`).
- La transcripción usa Groq Whisper con `LLM_API_KEY` cuando `LLM_BASE_URL` es de Groq.

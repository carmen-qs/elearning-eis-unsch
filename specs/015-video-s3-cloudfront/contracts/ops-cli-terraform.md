# Contrato: CLI de operación e infraestructura (amplía 013)

## `infra/aws/scripts/elearning.sh`

| Orden                   | Cambio                                                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `llave-video [--rotar]` | **Nueva**, con costo nulo. Genera el par RSA 2048 en un directorio temporal privado; sube la privada a SSM SecureString `/elearning-demo/secretos/CLOUDFRONT_PRIVATE_KEY` y la pública a SSM String `/elearning-demo/video/llave-publica`; borra los temporales; muestra solo prefijo y longitud. Sin `--rotar` no hace nada si ya existe. |
| `crear`                 | Llama a `llave-video` si falta, antes de `terraform apply`.                                                                                                                                                                                                                                                                                |
| `secretos`              | Ya **no** exige variables de Cloudflare Stream; `CLOUDFRONT_PRIVATE_KEY` no viene de `.env` (lo omite).                                                                                                                                                                                                                                    |
| `costo`                 | Agrega la fila «Video (S3 + CloudFront)»: almacenamiento estimado y CloudFront en nivel gratuito.                                                                                                                                                                                                                                          |
| `estado`                | Muestra GB guardados en el bucket de video.                                                                                                                                                                                                                                                                                                |
| `destruir`              | Sin cambio de uso: borra bucket (con videos), distribución, OAC, llaves y parámetros.                                                                                                                                                                                                                                                      |

## Terraform (`infra/aws/terraform/video.tf`)

Recursos: `aws_s3_bucket.videos` (+ `_public_access_block`, `_server_side_encryption_configuration`,
`_ownership_controls`, `_lifecycle_configuration`, `_cors_configuration`, `_policy`),
`aws_cloudfront_origin_access_control.videos`, `aws_cloudfront_public_key.video`, `aws_cloudfront_key_group.video`,
`aws_cloudfront_response_headers_policy.videos_cors`, `aws_cloudfront_distribution.videos`, políticas IAM de tarea
para `catalog` y `ai-assistant`. Salidas: `videos_bucket`, `videos_cloudfront_domain`, `videos_key_pair_id`.

Pruebas `terraform test` (proveedores simulados): bucket sin acceso público; política solo para el servicio
CloudFront con `AWS:SourceArn`; CORS con un único origen `https://elearning.kawsayyuyay.site`; IAM sin `s3:*` ni
`DeleteBucket`; distribución con `trusted_key_groups`; etiquetas obligatorias; sin `aws_cloudfront_distribution`
con `aliases` en la zona.

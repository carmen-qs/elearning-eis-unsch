# ADR-024: Video propio en S3 y CloudFront con URLs firmadas

- **Estado**: aprobada
- **Fecha**: 2026-12-16 (documenta decisiones tomadas el 2026-12-09 y desplegadas el 2026-12-11)
- **Spec**: [015-video-s3-cloudfront](../../specs/015-video-s3-cloudfront/spec.md) (detalle en `research.md` R1–R13)
- **Reemplaza en parte**: el uso obligatorio de Cloudflare Stream previsto en la propuesta y en la spec 013

## Contexto

La propuesta servía las clases desde Cloudflare Stream, que requiere una suscripción de pago y seis secretos más en
el despliegue. El demo se paga con créditos de estudiante (ADR-022) y la estudiante pidió videos reales, protegidos
y sin ese costo. Se mantienen dos reglas: solo los inscritos ven el video, y los servicios no guardan estado ni
transportan archivos.

## Decisión

- **S3 privado + CloudFront** en la nube y **MinIO** en local, con el mismo adaptador S3. Los puertos `VideoStorage`
  (catalog), `VideoSigner` (progress) y `CaptionsClient` (ai-assistant) ocultan el proveedor al dominio. El
  adaptador de Stream sigue disponible como opción, pero el despliegue ya no pide sus credenciales.
- **Subida directa del navegador al bucket** con URLs prefirmadas de 1 hora: un `PUT` hasta 100 MB y multiparte por
  encima, reanudable con `ListParts`. El archivo nunca pasa por el gateway ni por los servicios.
- **Validación en el servidor**: catalog lee las cabeceras por rangos con `mediainfo.js` y acepta MP4 (H.264 + AAC) o
  WebM (VP9/AV1 + Opus/Vorbis), hasta 2 GB y 60 minutos.
- **Reproducción con URLs firmadas de 15 minutos**: progress comprueba la inscripción y firma en local (RSA 2048) el
  video y sus subtítulos; el reproductor renueva la URL antes de que venza.
- **Origen cerrado**: el bucket bloquea el acceso público y solo acepta a la distribución (Origin Access Control con
  `AWS:SourceArn`); CloudFront exige firma (`trusted_key_groups`). El CORS del bucket solo admite el dominio de la
  plataforma.
- **Llave privada solo en SSM** (SecureString), generada por `elearning.sh llave-video`. Terraform lee únicamente la
  pública, así que la privada no queda en el repositorio ni en el estado.
- **Permisos mínimos**: catalog opera sobre `videos/*`, ai-assistant lee los videos y solo escribe
  `videos/*/captions.es.vtt`, y progress no tiene permisos de S3.
- **Subtítulos propios**: ai-assistant extrae el audio con ffmpeg, lo transcribe con Whisper en Groq y guarda el VTT,
  que también alimenta el RAG (ADR-019 y ADR-021).

## Alternativas descartadas

| Alternativa                            | Motivo de descarte                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------ |
| Cloudflare Stream                      | Requiere suscripción y credenciales; costo fijo frente a un demo pagado con créditos |
| Servir el video desde los servicios    | Rompe «sin estado» y gasta cómputo y red en transferir bytes                         |
| Subir por el gateway                   | Consume memoria y ancho de banda de las tareas                                       |
| Cookies firmadas                       | Necesitan un subdominio propio en la zona compartida con kawsay                      |
| URLs firmadas de 1 hora                | Dan más tiempo para compartir el enlace                                              |
| Generar la llave con `tls_private_key` | La privada quedaría en el estado de Terraform                                        |
| Whisper en Fargate o AWS Transcribe    | CPU y memoria en la tarea, o pago tras el nivel gratuito                             |

## Consecuencias

**Positivas**

- El costo estimado es de US$ 0,015 por día con 20 GB, mientras CloudFront siga en su nivel gratuito (1 TB de salida
  y 10 millones de peticiones al mes).
- El mismo flujo se prueba en local y en CI con MinIO, sin cuenta de AWS.
- Verificado en la nube el 2026-12-11: 403 sin firma en el bucket y en CloudFront, 403 en CORS desde otro origen y
  200 con una URL firmada.

**Negativas y riesgos aceptados**

- **Sin calidad adaptativa**: se entrega el archivo tal como se subió; con una conexión lenta puede haber pausas.
- **Sin DRM**: un inscrito puede descargar el video durante los 15 minutos de validez. La firma limita el reparto del
  enlace, no la copia.
- **Cuota de Groq** en el plan gratuito: 7 200 s de audio por hora, 28 800 s por día, 20 peticiones por minuto, 2 000
  por día y 25 MB por archivo. Un contador en Redis pospone lo que no cabe y hay una sola transcripción a la vez.
- `destruir` borra también los videos (`force_destroy`), y el almacenamiento se cobra aunque el entorno esté apagado.
- Rotar la llave (`llave-video --rotar`) exige aplicar Terraform y redesplegar progress.

**Cuándo revisarla**: si se necesita calidad adaptativa o DRM, o si el tráfico supera el nivel gratuito de CloudFront.

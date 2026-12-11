#!/usr/bin/env bash
# Órdenes de video (spec 015; contracts/ops-cli-terraform.md). Se carga con `source` desde elearning.sh.

SSM_LLAVE_PRIVADA_VIDEO="$SSM_RAIZ/secretos/CLOUDFRONT_PRIVATE_KEY"
SSM_LLAVE_PUBLICA_VIDEO="$SSM_RAIZ/video/llave-publica"

llave_video_existe() {
  aws ssm get-parameter --name "$SSM_LLAVE_PUBLICA_VIDEO" --query Parameter.Value --output text >/dev/null 2>&1 &&
    aws ssm get-parameter --name "$SSM_LLAVE_PRIVADA_VIDEO" --query Parameter.Name --output text >/dev/null 2>&1
}

# llave-video [--rotar]: par RSA 2048 para firmar las URLs de CloudFront. La privada va a SSM SecureString (la lee
# progress) y la pública a SSM String (la lee Terraform para el grupo de llaves). Costo nulo (parámetros estándar).
# La privada nunca se imprime ni pasa por la línea de órdenes: viaja en archivos temporales privados.
orden_llave_video() {
  verificar_identidad
  requiere openssl
  local rotar=0
  [[ "${1:-}" == "--rotar" ]] && rotar=1

  if ((rotar == 0)) && llave_video_existe; then
    info "La llave de firma de video ya existe en SSM: no se cambió nada (usa --rotar para reemplazarla)."
    return 0
  fi
  if ((rotar == 1)); then
    confirmar "Se reemplazará la llave de firma de video. Después ejecuta «plan»/«encender» para publicar la nueva llave pública y reiniciar progress; las URLs firmadas vigentes dejarán de funcionar."
  fi

  local dir
  dir="$(umask 077 && mktemp -d)"
  # shellcheck disable=SC2064  # se expande ahora a propósito: la ruta es fija
  trap "rm -rf '$dir'; trap - RETURN" RETURN
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$dir/privada.pem" 2>/dev/null ||
    morir "$SALIDA_ERROR" "openssl no pudo generar la llave."
  openssl pkey -in "$dir/privada.pem" -pubout -out "$dir/publica.pem" 2>/dev/null ||
    morir "$SALIDA_ERROR" "openssl no pudo extraer la llave pública."

  aws ssm put-parameter --name "$SSM_LLAVE_PRIVADA_VIDEO" --type SecureString --overwrite \
    --description "Origen llave-video (elearning.sh llave-video). Usado por: progress" \
    --value "file://$dir/privada.pem" >/dev/null || morir "$SALIDA_ERROR" "No se pudo guardar la llave privada en SSM."
  aws ssm put-parameter --name "$SSM_LLAVE_PUBLICA_VIDEO" --type String --overwrite \
    --description "Llave publica de firma de video (CloudFront)" \
    --value "file://$dir/publica.pem" >/dev/null || morir "$SALIDA_ERROR" "No se pudo guardar la llave pública en SSM."

  info "  CLOUDFRONT_PRIVATE_KEY · $(describir_secreto "$(<"$dir/privada.pem")")"
  : >"$dir/privada.pem"
  registrar "llave-video: $([[ $rotar == 1 ]] && echo rotada || echo creada)"
  info "✅ Llave de firma de video guardada en SSM."
}

# GB guardados en el bucket de video (para «estado»); vacío si el bucket no existe.
gb_videos() {
  local bucket="elearning-demo-videos-$CUENTA_AWS" bytes
  bytes="$(aws cloudwatch get-metric-statistics --namespace AWS/S3 --metric-name BucketSizeBytes \
    --dimensions Name=BucketName,Value="$bucket" Name=StorageType,Value=StandardStorage \
    --start-time "$(date -u -d '-3 days' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -v-3d +%Y-%m-%dT%H:%M:%SZ)" \
    --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --period 86400 --statistics Average \
    --query 'max_by(Datapoints, &Timestamp).Average' --output text 2>/dev/null || true)"
  [[ -n "$bytes" && "$bytes" != "None" ]] || return 0
  python3 -I -c 'import sys; print(f"{float(sys.argv[1]) / 1e9:.2f}".replace(".", ","))' "$bytes"
}

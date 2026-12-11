#!/usr/bin/env bash
# Guardia de identidad (FR-004; contracts/ops-cli.md reglas 1 y 2). Se carga con `source` después de comun.sh.

# Fija el entorno de AWS CLI. En la máquina de la estudiante: siempre el perfil `elearning` y nunca
# credenciales sueltas del entorno (podrían ser del otro proyecto). En GitHub Actions: las credenciales OIDC.
preparar_aws() {
  export AWS_REGION="us-east-1" AWS_DEFAULT_REGION="us-east-1" AWS_PAGER=""
  if en_github; then
    unset AWS_PROFILE
  else
    unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_DEFAULT_PROFILE
    export AWS_PROFILE="elearning"
  fi
}

# Comprueba que la identidad sea la del proyecto. Exporta CUENTA_AWS.
verificar_identidad() {
  preparar_aws
  local arn
  arn="$(aws sts get-caller-identity --query Arn --output text 2>/dev/null)" ||
    morir "$SALIDA_IDENTIDAD" "No se pudo obtener la identidad de AWS (¿perfil elearning configurado?)."

  local patron
  if en_github; then
    patron='^arn:aws:sts::[0-9]{12}:assumed-role/elearning-github-(operar|lectura|deploy)/'
  else
    patron='^arn:aws:iam::[0-9]{12}:user/elearning-deployer$'
  fi
  if [[ ! "$arn" =~ $patron ]]; then
    morir "$SALIDA_IDENTIDAD" "Identidad AWS no permitida: se esperaba elearning-deployer (perfil elearning)."
  fi

  CUENTA_AWS="$(aws sts get-caller-identity --query Account --output text)"
  export CUENTA_AWS
}

# Verifica temprano el token DNS de Cloudflare (sin mostrarlo) y lo deja solo en el entorno de Terraform.
preparar_cloudflare() {
  local token
  if en_github; then
    token="${CLOUDFLARE_DNS_API_TOKEN:-}"
  else
    token="$(leer_env CLOUDFLARE_DNS_API_TOKEN || true)"
  fi
  [[ -n "$token" ]] ||
    morir "$SALIDA_ERROR" "Falta CLOUDFLARE_DNS_API_TOKEN (en .env, o como secreto del environment en GitHub)."

  local estado
  estado="$(curl -sS --max-time 15 -H "Authorization: Bearer $token" \
    https://api.cloudflare.com/client/v4/user/tokens/verify |
    python3 -I -c 'import sys,json
try:
  d=json.load(sys.stdin); print((d.get("result") or {}).get("status","invalido") if d.get("success") else "invalido")
except Exception: print("invalido")')"
  if [[ "$estado" != "active" ]]; then
    morir "$SALIDA_ERROR" "El token DNS de Cloudflare no está activo (¿venció a los 90 días?). Renuévalo siguiendo docs/runbook-despliegue.md."
  fi
  export CLOUDFLARE_API_TOKEN="$token"
}

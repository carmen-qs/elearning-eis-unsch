#!/usr/bin/env bash
# shellcheck disable=SC2034  # variables usadas por los demás archivos del CLI
# Utilidades comunes del CLI (contracts/ops-cli.md «Reglas comunes»). Se carga con `source`.

RAIZ_REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
DIR_AWS="$RAIZ_REPO/infra/aws"
DIR_TF="${ELEARNING_DIR_TF:-$DIR_AWS/terraform}" # las pruebas del CLI usan una carpeta temporal
DIR_EVIDENCIAS="$RAIZ_REPO/.local-evidencias/013"
SSM_RAIZ="/elearning/demo"
SSM_CONFIG="$SSM_RAIZ/config"

# Códigos de salida.
readonly SALIDA_OK=0 SALIDA_ERROR=1 SALIDA_CANCELADO=2 SALIDA_IDENTIDAD=3 SALIDA_ESTADO=4

APROBADO="${APROBADO:-0}"

info() { printf '%s\n' "$*"; }
aviso() { printf '⚠️  %s\n' "$*" >&2; }
error() { printf '❌ %s\n' "$*" >&2; }

morir() { # morir <código> <mensaje>
  error "$2"
  exit "$1"
}

en_github() { [[ "${GITHUB_ACTIONS:-}" == "true" ]]; }

# Escribe una línea en el registro local de evidencias (nunca secretos). En GitHub, en el resumen del job.
registrar() {
  local linea
  linea="$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"
  if en_github && [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf -- '- %s\n' "$*" >>"$GITHUB_STEP_SUMMARY"
  elif [[ "${ELEARNING_SIN_EVIDENCIAS:-0}" != "1" ]]; then
    mkdir -p "$DIR_EVIDENCIAS"
    printf '%s\n' "$linea" >>"$DIR_EVIDENCIAS/$(date +%Y-%m-%d)-operaciones.log"
  fi
}

# Pide confirmación explícita antes de cualquier cambio con costo (FR-002). Con --aprobado (p. ej. en GitHub,
# donde la aprobación ya se dio en el environment protegido) no pregunta.
confirmar() { # confirmar <mensaje>
  if [[ "$APROBADO" == "1" ]]; then
    info "Aprobado de antemano (--aprobado): $1"
    return 0
  fi
  if [[ ! -t 0 ]]; then
    morir "$SALIDA_CANCELADO" "Se necesita confirmación interactiva (o --aprobado) para: $1"
  fi
  local respuesta
  printf '\n%s\nEscribe «si» para continuar: ' "$1"
  read -r respuesta
  [[ "$respuesta" == "si" ]] || morir "$SALIDA_CANCELADO" "Cancelado: no se cambió nada."
}

# Lee una variable de .env sin cargar el archivo entero ni imprimir su valor.
leer_env() { # leer_env <NOMBRE>
  local archivo="${ELEARNING_ENV:-$RAIZ_REPO/.env}" linea valor # las pruebas usan un .env falso
  [[ -f "$archivo" ]] || return 1
  linea="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$1=" "$archivo" | tail -n 1)" || return 1
  valor="${linea#*=}"
  valor="${valor%$'\r'}"
  if [[ "$valor" =~ ^\"(.*)\"$ ]]; then
    valor="${BASH_REMATCH[1]}"
    valor="${valor//\\n/$'\n'}"
  elif [[ "$valor" =~ ^\'(.*)\'$ ]]; then
    valor="${BASH_REMATCH[1]}"
  fi
  printf '%s' "$valor"
}

# Describe un secreto sin mostrarlo: prefijo de 4 caracteres y longitud.
describir_secreto() { # describir_secreto <valor>
  local v="$1"
  if ((${#v} <= 8)); then
    printf 'longitud=%s' "${#v}"
  else
    printf 'prefijo=%s… longitud=%s' "${v:0:4}" "${#v}"
  fi
}

requiere() { # requiere <comando>...
  local c
  for c in "$@"; do
    command -v "$c" >/dev/null 2>&1 || morir "$SALIDA_ERROR" "Falta el comando «$c» (ver infra/aws/README.md)."
  done
}

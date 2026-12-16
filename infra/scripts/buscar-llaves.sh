#!/usr/bin/env bash
# Busca llaves y URLs firmadas en los archivos versionados (spec 015, SC-007). Termina con 1 si encuentra alguna.
# Solo muestra el archivo, nunca el valor. Uso: infra/scripts/buscar-llaves.sh [carpeta-del-repositorio]
set -euo pipefail
cd "${1:-.}"

# Cada patrón exige el valor completo: nombrar «gsk_» o «X-Amz-Signature» en código o documentación no cuenta.
PATRONES=(
  '-----BEGIN ([A-Z]+ )?PRIVATE KEY-----(\\n|[[:space:]])*[A-Za-z0-9+/=]{40,}'
  'X-Amz-Signature=[0-9a-f]{64}'
  'gsk_[A-Za-z0-9]{40,}'
  'sk_(live|test)_[A-Za-z0-9]{16,}'
  '(AKIA|ASIA)[A-Z0-9]{16}'
)

encontrados=0
for patron in "${PATRONES[@]}"; do
  # -z trata el archivo como una sola línea, para ver el contenido que sigue a la cabecera PEM.
  while IFS= read -r archivo; do
    echo "❌ Posible llave en $archivo (patrón ${patron:0:18}…)"
    encontrados=1
  done < <(git ls-files -z | xargs -0 grep -lIzP -e "$patron" 2>/dev/null || true)
done
((encontrados == 0)) && echo "✅ Sin llaves en el repositorio."
exit "$encontrados"

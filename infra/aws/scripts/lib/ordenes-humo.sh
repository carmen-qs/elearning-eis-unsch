#!/usr/bin/env bash
# Prueba de humo del entorno publicado (quickstart.md §5; data-model.md §6). Se carga con `source` desde elearning.sh.
# Flujos: https (sin bucle de redirecciones), salud de los 7 servicios, inicio de sesión, catálogo. La compra en
# sandbox y la pregunta al asistente se añaden en US3 (tasks.md T055). Guarda un JSON en .local-evidencias/013/
# (o en $HUMO_SALIDA) y termina con 1 si algún flujo falla. Nunca imprime credenciales ni tokens.

HUMO_URL_POR_DEFECTO="https://elearning.kawsayyuyay.site"

# pedir <método> <ruta> [cuerpo JSON] → deja HTTP_CODIGO, HTTP_MS y HTTP_CUERPO; devuelve el código de salida de curl.
pedir() {
  local metodo="$1" ruta="$2" cuerpo="${3:-}" archivo salida rc
  archivo="$(mktemp)"
  local args=(-sS -o "$archivo" -w '%{http_code} %{time_total}' --max-time 20 --max-redirs 5 -L -X "$metodo")
  [[ -n "$cuerpo" ]] && args+=(-H 'Content-Type: application/json' --data-binary "$cuerpo")
  salida="$(curl "${args[@]}" "$HUMO_URL$ruta" 2>/dev/null)"
  rc=$?
  HTTP_CODIGO="${salida%% *}"
  HTTP_MS="$(python3 -I -c 'import sys; print(int(float(sys.argv[1] or 0) * 1000))' "${salida##* }" 2>/dev/null || echo 0)"
  HTTP_CUERPO="$(cat "$archivo")"
  rm -f "$archivo"
  return "$rc"
}

RESULTADOS=()
resultado() { # resultado <flujo> <ok:true|false> <ms> <detalle>
  RESULTADOS+=("$(python3 -I -c 'import json,sys; print(json.dumps({"flujo": sys.argv[1], "ok": sys.argv[2] == "true", "ms": int(sys.argv[3]), "detalle": sys.argv[4]}, ensure_ascii=False))' "$1" "$2" "$3" "$4")")
  if [[ "$2" == "true" ]]; then info "  ✅ $1 ($3 ms) $4"; else info "  ❌ $1: $4"; fi
}

humo_https() {
  local rc=0
  pedir GET "/" || rc=$?
  if ((rc == 47)); then
    resultado https false 0 "bucle de redirecciones: revisa la Configuration Rule de SSL Full (strict) (quickstart.md §3.1)"
  elif ((rc != 0)); then
    resultado https false 0 "sin respuesta HTTPS (curl $rc): certificado, DNS o ALB"
  elif [[ "$HTTP_CODIGO" != "200" ]]; then
    resultado https false "$HTTP_MS" "la portada respondió $HTTP_CODIGO"
  else
    resultado https true "$HTTP_MS" "portada por HTTPS"
  fi
}

humo_salud() {
  local s caidos=() total=0
  for s in auth catalog purchase progress certificate ai-assistant; do
    pedir GET "/api/$s/health" || true
    total=$((total + HTTP_MS))
    [[ "$HTTP_CODIGO" == "200" ]] || caidos+=("$s=$HTTP_CODIGO")
  done
  # notification-worker no recibe tráfico: se comprueba que tenga tareas en marcha.
  local nw
  nw="$(aws ecs describe-services --cluster elearning-demo --services notification-worker \
    --query 'services[0].runningCount' --output text 2>/dev/null || echo 0)"
  [[ "$nw" =~ ^[1-9] ]] || caidos+=("notification-worker=sin tareas")
  if ((${#caidos[@]} == 0)); then
    resultado salud true "$total" "7/7 servicios"
  else
    resultado salud false "$total" "caídos: ${caidos[*]}"
  fi
}

humo_login() {
  if [[ "${HUMO_SIN_LOGIN:-0}" == "1" ]] || en_github; then
    return 0
  fi
  local email clave cuerpo
  email="$(leer_env SEED_DIRECTOR_EMAIL || true)"
  clave="$(leer_env SEED_DIRECTOR_PASSWORD || true)"
  if [[ -z "$email" || -z "$clave" ]]; then
    resultado login false 0 "faltan SEED_DIRECTOR_EMAIL/PASSWORD en .env"
    return 0
  fi
  cuerpo="$(python3 -I -c 'import json,sys; print(json.dumps({"email": sys.argv[1], "password": sys.argv[2]}))' "$email" "$clave")"
  pedir POST "/api/auth/login" "$cuerpo" || true
  if [[ "$HTTP_CODIGO" == "200" && "$HTTP_CUERPO" == *accessToken* ]]; then
    resultado login true "$HTTP_MS" "la Dirección semilla inicia sesión"
  else
    resultado login false "$HTTP_MS" "inicio de sesión respondió $HTTP_CODIGO"
  fi
}

humo_catalogo() {
  pedir GET "/api/catalog/courses" || true
  if [[ "$HTTP_CODIGO" == "200" ]] && python3 -I -c 'import json,sys; json.loads(sys.argv[1])' "$HTTP_CUERPO" 2>/dev/null; then
    resultado catalogo true "$HTTP_MS" "listado de cursos"
  else
    resultado catalogo false "$HTTP_MS" "el catálogo respondió $HTTP_CODIGO"
  fi
}

orden_humo() {
  verificar_identidad
  requiere curl
  HUMO_URL="${HUMO_URL:-$HUMO_URL_POR_DEFECTO}"
  RESULTADOS=()
  info "Prueba de humo contra $HUMO_URL"
  humo_https
  humo_salud
  humo_login
  humo_catalogo

  local tag config nivel archivo json
  tag="$(etiqueta_imagen)"
  config="$(leer_config)"
  nivel="$(campo_config "${config:-$CONFIG_POR_DEFECTO}" nivel)"
  json="$(printf '%s\n' "${RESULTADOS[@]}" | python3 -I -c '
import json, sys, datetime
r = [json.loads(l) for l in sys.stdin if l.strip()]
print(json.dumps({"fecha": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
  "url": sys.argv[1], "image_tag": sys.argv[2], "nivel": sys.argv[3], "resultados": r,
  "aprobados": sum(x["ok"] for x in r), "total": len(r)}, ensure_ascii=False, indent=2))' "$HUMO_URL" "$tag" "$nivel")"

  if [[ -n "${HUMO_SALIDA:-}" ]]; then
    archivo="$HUMO_SALIDA"
  elif ! en_github; then
    mkdir -p "$DIR_EVIDENCIAS"
    archivo="$DIR_EVIDENCIAS/$(date +%Y-%m-%d)-humo.json"
  fi
  [[ -n "${archivo:-}" ]] && printf '%s\n' "$json" >"$archivo"

  local aprobados total
  aprobados="$(python3 -I -c 'import json,sys; print(json.loads(sys.argv[1])["aprobados"])' "$json")"
  total="${#RESULTADOS[@]}"
  registrar "humo: $aprobados/$total ($tag)"
  if ((aprobados == total)); then
    info "✅ Humo $aprobados/$total."
  else
    morir "$SALIDA_ERROR" "Humo $aprobados/$total: revisa los flujos marcados con ❌."
  fi
}

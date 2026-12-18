# Read the shared KEY=value subset used by the Lighthouse scripts and systemd.
dams_load_env() {
  local file="$1" key line value seen='|'
  local format='^([A-Z][A-Z0-9_]*)=([A-Za-z0-9_./:@,+%=-]*)$'
  shift
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ -z "$line" || "$line" == \#* ]] && continue
    if [[ ! "$line" =~ $format ]]; then
      printf '配置格式错误，请使用无引号、无空格的 KEY=value：%s\n' "$file" >&2
      return 1
    fi
    key="${BASH_REMATCH[1]}"
    value="${BASH_REMATCH[2]}"
    if [[ " $* " != *" $key "* || "$seen" == *"|$key|"* ]]; then
      printf '配置包含未支持或重复的键：%s (%s)\n' "$key" "$file" >&2
      return 1
    fi
    seen+="$key|"
    printf -v "$key" '%s' "$value"
  done < "$file"
}

dams_check_override() {
  local override="$HOME/.config/systemd/user/dams.service.d/90-deepseek.conf"
  if [[ -e "$override" || -L "$override" ]]; then
    echo '旧版 90-deepseek.conf 会覆盖 .env，请先按手册迁移。' >&2
    return 1
  fi
}

dams_current_db() {
  if [[ -f "$1/ledger.path" ]]; then
    cat "$1/ledger.path"
  else
    sed -n 's/^DAMS_DB=//p' "$1/service.env"
  fi
}

# A subshell keeps service credentials out of later deployment steps.
dams_check_runtime() (
  local names=(STUDIO_ORIGIN APP_PORT DAMS_DB DAMS_SECRET DEEPSEEK_API_KEY
    DAMS_VERIFIED_RATES DAMS_EDITS_ENABLED KEY_ORIGIN BYOK_APPROVED QWEN_WORKSPACE DAMS_PROJECT_LIMIT DAMS_DAILY_ROUNDS)
  unset "${names[@]}"
  dams_load_env "$2" "${names[@]}" || exit 1
  export "${names[@]}"
  "$1" --check-config
)
dams_lock() {
  exec 9>"$DAMS_INSTALL/.deployment.lock"
  flock -n 9 || { echo '已有服务变更在执行，请稍后再试。' >&2; return 1; }
}

dams_private_file() {
  [[ -f "$1" && ! -L "$1" && -O "$1" && "$(stat -c '%a' "$1")" =~ ^(400|600)$ ]] ||
    { echo "检查 $1 的属主与权限 600。" >&2; return 1; }
}

dams_validate_service() {
  local active_db
  # dams_load_env assigns these locals by name to keep keys scoped to this check.
  # shellcheck disable=SC2034
  local DAMS_SECRET="" DEEPSEEK_API_KEY DAMS_VERIFIED_RATES DAMS_EDITS_ENABLED KEY_ORIGIN BYOK_APPROVED QWEN_WORKSPACE DAMS_PROJECT_LIMIT DAMS_DAILY_ROUNDS
  unset STUDIO_ORIGIN APP_PORT DAMS_DB
  dams_check_override
  dams_private_file "$DAMS_SERVICE_ENV"
  dams_load_env "$DAMS_SERVICE_ENV" STUDIO_ORIGIN APP_PORT DAMS_DB DAMS_SECRET DEEPSEEK_API_KEY \
    DAMS_VERIFIED_RATES DAMS_EDITS_ENABLED KEY_ORIGIN BYOK_APPROVED QWEN_WORKSPACE DAMS_PROJECT_LIMIT DAMS_DAILY_ROUNDS
  [[ "${STUDIO_ORIGIN:-}" =~ ^https://[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || fail '请核对 STUDIO_ORIGIN。'
  [[ "${APP_PORT:-}" =~ ^(8080|18087)$ ]] || fail '请检查 APP_PORT。'
  [[ "${DAMS_DB:-}" == /* && -w "$(dirname "$DAMS_DB")" ]] || fail '请检查 DAMS_DB。'
  if [[ -L "$DAMS_INSTALL/current" ]]; then
    active_db="$(dams_current_db "$DAMS_INSTALL/current")"
    [[ "$active_db" == "$DAMS_DB" && -f "$DAMS_DB" && -w "$DAMS_DB" ]] || fail '请保持原账本路径且确保可写。'
  fi
  [[ "${DAMS_EDITS_ENABLED:-}" =~ ^[01]$ && "${DAMS_VERIFIED_RATES:-}" =~ ^[01]$ ]] || fail '两个业务开关必须为 0 或 1。'
  [[ ${#DAMS_SECRET} -ge 32 ]] || fail 'DAMS_SECRET 必须至少 32 字节。'
  [[ "$DAMS_VERIFIED_RATES" == 0 || -n "${DEEPSEEK_API_KEY:-}" ]] || fail '启用平台需填写 DEEPSEEK_API_KEY。'
  export STUDIO_ORIGIN APP_PORT DAMS_DB DAMS_EXPECT_EDITS="$DAMS_EDITS_ENABLED"
}

dams_ready() {
  systemctl --user is-active --quiet dams.service &&
    curl -q -fsS --max-time 2 "http://127.0.0.1:$APP_PORT/healthz" |
    python3 -c 'import json,sys
h=json.load(sys.stdin)
sys.exit(h.get("fixture") is not False or h.get("release") != sys.argv[1] or h.get("editsEnabled") is not (sys.argv[2]=="1"))' "$1" "$DAMS_EXPECT_EDITS"
}

dams_wait_ready() {
  for _ in {1..20}; do
    if dams_ready "$1" 2>/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}

dams_install_cli() {
  local cli="$HOME/.local/bin/dams"
  mkdir -p "$HOME/.local/bin"
  if [[ -L "$cli" ]] || { [[ -e "$cli" ]] && ! grep -Fxq '# Dams service CLI' "$cli"; }; then
    fail "已有同名命令，保留原文件 $cli。"
  fi
  cat > "$cli" <<'CLI'
#!/usr/bin/env bash
# Dams service CLI
set -eu
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
case "${1:-}" in
  start|restart|stop|status|logs|retention|prune)
    exec bash "$HOME/.local/share/dams/ops/scripts/deploy-lighthouse.sh" "$@" ;;
  *) echo '用法：dams start|restart|stop|status|logs|retention|prune --apply' >&2; exit 2 ;;
esac
CLI
  chmod 700 "$cli"
}

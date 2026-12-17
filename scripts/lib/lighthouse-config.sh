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
    DAMS_VERIFIED_RATES DAMS_EDITS_ENABLED KEY_ORIGIN BYOK_APPROVED QWEN_WORKSPACE)
  unset "${names[@]}"
  dams_load_env "$2" "${names[@]}" || exit 1
  export "${names[@]}"
  "$1" --check-config
)

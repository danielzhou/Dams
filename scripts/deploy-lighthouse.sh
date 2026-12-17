#!/usr/bin/env bash
# Operator entry point for the existing Lighthouse deployment workflow.
set -euo pipefail
umask 077

PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
config_dir="$HOME/.config/dams"
unit="$HOME/.config/systemd/user/dams.service"
operator_env="$config_dir/deploy.env"
DAMS_SERVICE_ENV="$config_dir/.env"
DAMS_INSTALL="$HOME/.local/share/dams/releases"
DAMS_BACKUP_DIR="$HOME/.local/share/dams/backup"
export DAMS_SERVICE_ENV DAMS_INSTALL DAMS_BACKUP_DIR

fail() { printf '%s\n' "$*" >&2; exit 1; }

# shellcheck source=scripts/lib/lighthouse-config.sh
source "$PROJECT_ROOT/scripts/lib/lighthouse-config.sh"
action="${1:-}"
case "$action" in
  start|stop|restart) [[ $# -eq 1 ]] || fail "不接受附加参数" ;;
  prepare) [[ $# -eq 1 ]] || fail '用法：deploy-lighthouse.sh prepare' ;;
  proxy)
    [[ $# -eq 2 && "$2" == /* && -f "$2" ]] ||
      fail '用法：deploy-lighthouse.sh proxy <已编辑的 Caddyfile 绝对路径>'
    ;;
  migrate|check|deploy)
    [[ $# -eq 2 && "$2" =~ ^[a-f0-9]{40}$ ]] ||
      fail '用法：deploy-lighthouse.sh check|deploy <已审核的完整提交 SHA>'
    RELEASE="$2"
    export RELEASE
    ;;
  *) fail '用法：deploy-lighthouse.sh prepare | start | restart | stop | migrate <SHA> | proxy <Caddyfile> | check <SHA> | deploy <SHA>' ;;
esac

[[ "$(uname -s)" == Linux && "$(id -u)" != 0 ]] ||
  fail '请在 Lighthouse 上使用普通部署账号运行。'

prepare() {
  install -d -m 700 "$config_dir" "$DAMS_INSTALL" "$DAMS_BACKUP_DIR" "$HOME/.local/share/dams/data"
  install -d -m 755 "$(dirname "$unit")"
  if [[ ! -e "$DAMS_SERVICE_ENV" && ! -L "$DAMS_SERVICE_ENV" ]]; then
    command -v openssl >/dev/null || fail '缺少依赖：openssl'
    local secret
    secret="$(openssl rand -hex 32)"
    (
      set -o noclobber
      {
        sed '/^DAMS_DB=$/d; /^DAMS_SECRET=$/d' "$PROJECT_ROOT/deploy/lighthouse.env.example"
        printf 'DAMS_DB=%s\nDAMS_SECRET=%s\n' "$HOME/.local/share/dams/data/dams.sqlite" "$secret"
      } > "$DAMS_SERVICE_ENV"
    )
  fi
  if [[ ! -e "$operator_env" && ! -L "$operator_env" ]]; then
    (set -o noclobber; cat "$PROJECT_ROOT/deploy/lighthouse-operator.env.example" > "$operator_env")
  fi
  if [[ ! -e "$unit" && ! -L "$unit" ]]; then
    cp -n "$PROJECT_ROOT/deploy/dams.service" "$unit"
    chmod 644 "$unit"
  fi
  cmp -s "$unit" "$PROJECT_ROOT/deploy/dams.service" ||
    fail "现有服务单元与送测单元不同，请人工核对：$unit"
  printf '请编辑 %s 和 %s，然后运行 check <SHA>。\n' "$DAMS_SERVICE_ENV" "$operator_env"
}

check_source() {
  local go_version go_minor
  [[ "$(git -C "$PROJECT_ROOT" rev-parse HEAD)" == "$RELEASE" ]] ||
    fail '仓库 HEAD 与送测 SHA 不同，请按手册检出对应提交。'
  [[ -z "$(git -C "$PROJECT_ROOT" status --porcelain)" ]] ||
    fail '送测仓库存在未提交文件，请使用干净的检出。'
  go_version="$(GOTOOLCHAIN=local go env GOVERSION)"
  [[ "$go_version" =~ ^go1\.([0-9]+)\.([0-9]+)$ ]] || fail '请安装 Go 1.26 或更高的稳定版本。'
  go_minor="${BASH_REMATCH[1]}"
  (( go_minor >= 26 )) || fail '请安装 Go 1.26 或更高的稳定版本。'
}

check() {
  local command_name file
  local required=(curl python3 systemctl journalctl stat sha256sum flock age)
  if [[ -z "${DAMS_BINARY:-}" ]]; then
    required+=(git go cc)
  fi
  for command_name in "${required[@]}"; do
    command -v "$command_name" >/dev/null || fail "缺少依赖：$command_name"
  done
  if [[ -z "${DAMS_BINARY:-}" ]]; then
    check_source
  fi
  python3 -c 'import sqlite3; assert hasattr(sqlite3.Connection, "serialize")' ||
    fail 'Python sqlite3 缺少 serialize，无法执行加密账本备份。'
  systemctl --user show-environment >/dev/null ||
    fail '无法连接用户级 systemd，请确认以部署账号进入正常登录会话。'
  cmp -s "$unit" "$PROJECT_ROOT/deploy/dams.service" ||
    fail '请先运行 prepare 并核对用户级服务单元。'
  for file in "$DAMS_SERVICE_ENV" "$operator_env"; do
    [[ -f "$file" && ! -L "$file" && -O "$file" && "$(stat -c '%a' "$file")" =~ ^(400|600)$ ]] ||
      fail "请确认配置文件归当前用户所有，权限为 600 或 400：$file"
  done
  unset STUDIO_ORIGIN APP_PORT DAMS_DB DAMS_SECRET DEEPSEEK_API_KEY DAMS_VERIFIED_RATES
  unset DAMS_EDITS_ENABLED KEY_ORIGIN BYOK_APPROVED QWEN_WORKSPACE DAMS_PUBLIC_API AGE_RECIPIENT
  dams_check_override
  dams_load_env "$DAMS_SERVICE_ENV" STUDIO_ORIGIN APP_PORT DAMS_DB DAMS_SECRET DEEPSEEK_API_KEY \
    DAMS_VERIFIED_RATES DAMS_EDITS_ENABLED KEY_ORIGIN BYOK_APPROVED QWEN_WORKSPACE
  dams_load_env "$operator_env" DAMS_PUBLIC_API AGE_RECIPIENT
  : "${DAMS_SECRET:=}"
  local origin='^https://[A-Za-z0-9][A-Za-z0-9.-]*$'
  [[ "${STUDIO_ORIGIN:-}" =~ $origin && "${DAMS_PUBLIC_API:-}" =~ $origin ]] ||
    fail 'STUDIO_ORIGIN 与 DAMS_PUBLIC_API 须为纯 HTTPS origin，去掉路径和尾斜杠。'
  [[ "${APP_PORT:-}" =~ ^(8080|18087)$ && "${DAMS_DB:-}" == /* && -w "$(dirname "$DAMS_DB")" &&
     ${#DAMS_SECRET} -ge 32 ]] || fail '检查 APP_PORT（8080 或 18087）、可写持久账本目录和 DAMS_SECRET。'
  export APP_PORT
  [[ "${DAMS_EDITS_ENABLED:-}" =~ ^[01]$ && "${DAMS_VERIFIED_RATES:-}" =~ ^[01]$ ]] ||
    fail 'DAMS_EDITS_ENABLED 与 DAMS_VERIFIED_RATES 必须填 0 或 1。'
  if [[ "$DAMS_VERIFIED_RATES" == 1 && -z "${DEEPSEEK_API_KEY:-}" ]]; then
    fail '开启平台计费前需填写已批准的 DEEPSEEK_API_KEY。'
  fi
  if [[ -L "$DAMS_INSTALL/current" ]]; then
    [[ "${AGE_RECIPIENT:-}" == age1* ]] || fail '已有后端版本，请填写加密备份的 AGE_RECIPIENT 公钥。'
    local active_db
    active_db="$(dams_current_db "$DAMS_INSTALL/current")"
    [[ "$active_db" == "$DAMS_DB" && -f "$DAMS_DB" ]] ||
      fail '已上线的版本必须沿用同一账本，迁移请单独评审。'
  fi
  DAMS_EXPECT_EDITS="$DAMS_EDITS_ENABLED"
  export STUDIO_ORIGIN DAMS_PUBLIC_API DAMS_DB DAMS_EXPECT_EDITS AGE_RECIPIENT
  export GOTOOLCHAIN=local CGO_ENABLED=1
  unset DAMS_SECRET DEEPSEEK_API_KEY
  printf '预检通过。送测提交 %s，改版开关 %s。\n' "$RELEASE" "$DAMS_EXPECT_EDITS"
}

# The SSH receiver installs only the application binary. Upgrade the operator
# files once, from the matching public bundle, without touching private values.
if [[ "$action" == migrate ]]; then
  [[ "$(id -un)" == dams ]] || fail '请以 dams 用户迁移。'
  exec 8>"$config_dir/receive.lock"
  flock -n 8 || fail '接收器正在工作，请稍后再试。'
  exec 9>"$DAMS_INSTALL/.deployment.lock"
  flock -n 9 || fail '已有部署在执行。'
  active="$DAMS_INSTALL/current"
  grep -Fxq "RELEASE=$RELEASE" "$active/version.env" || fail '当前程序与迁移包版本不同。'
  dams_check_override
  [[ -f "$DAMS_SERVICE_ENV" && ! -L "$DAMS_SERVICE_ENV" && -O "$DAMS_SERVICE_ENV" &&
     "$(stat -c '%a' "$DAMS_SERVICE_ENV")" =~ ^(400|600)$ ]] || fail '请检查 .env 属主和权限 600。'
  dams_check_runtime "$active/dams" "$DAMS_SERVICE_ENV"
  ops="$HOME/.local/share/dams/ops"
  cmp -s "$unit" "$ops/deploy/dams.service" || fail '现有服务单元有自定义改动，请先核对。'
  backup="$(mktemp -d "$ops/previous-XXXXXX")"
  cp -p "$unit" "$config_dir/receive-demo.sh" "$backup/"
  cp -Rp "$ops/scripts" "$backup/"
  echo "原运维文件备份 $backup"
  cd "$PROJECT_ROOT"
  install -m 700 scripts/{deploy-lighthouse,deploy-dams,backup,check-smoke}.sh "$ops/scripts/"
  install -m 600 scripts/lib/lighthouse-config.sh "$ops/scripts/lib/"
  install -m 600 deploy/dams.service "$ops/deploy/"
  install -m 644 deploy/dams.service "$unit"
  install -m 700 deploy/receive-demo.sh "$config_dir/receive-demo.sh"
  systemctl --user daemon-reload
  echo '已安装。核对 .env 后执行 bash ~/.local/share/dams/ops/scripts/deploy-lighthouse.sh restart'
  exit 0
fi

# Day-to-day service control uses the active binary, without building or deploying.
if [[ "$action" == stop ]]; then
  exec systemctl --user stop dams.service
fi
if [[ "$action" == start || "$action" == restart ]]; then
  exec 9>"$DAMS_INSTALL/.deployment.lock"
  flock -n 9 || fail '已有部署在执行。'
  cfg="$DAMS_SERVICE_ENV"
  active="$DAMS_INSTALL/current"
  cmp -s "$unit" "$PROJECT_ROOT/deploy/dams.service" || fail '请先迁移用户服务单元。'
  dams_check_override
  [[ -f "$cfg" && ! -L "$cfg" && -O "$cfg" && "$(stat -c '%a' "$cfg")" =~ ^(400|600)$ ]] ||
    fail "请检查 $cfg 的属主和权限 600。"
  db="$(dams_current_db "$active")"
  [[ -f "$db" ]] && grep -Fxq "DAMS_DB=$db" "$cfg" || fail '请保持原账本路径。'
  dams_check_runtime "$active/dams" "$cfg"
  port="$(sed -n 's/^APP_PORT=//p' "$cfg")"
  [[ "$port" =~ ^(8080|18087)$ ]] || fail '请设置 APP_PORT=8080 或 18087。'
  systemctl --user daemon-reload
  systemctl --user "$action" dams.service
  version="$(sed -n 's/^RELEASE=//p' "$active/version.env")"
  for _ in {1..20}; do
    if curl -q -fsS --max-time 2 "http://127.0.0.1:$port/healthz" 2>/dev/null |
      python3 -c 'import json,sys; h=json.load(sys.stdin); sys.exit(h.get("release") != sys.argv[1] or h.get("fixture") is not False)' "$version" 2>/dev/null; then
      echo "Dams ready $version"
      exit 0
    fi
    sleep 1
  done
  fail '未就绪，请检查 dams.service 启动日志。'
fi
if [[ "$action" == prepare ]]; then
  prepare
  exit 0
fi
if [[ "$action" == proxy ]]; then
  mkdir -p "$PROJECT_ROOT/logs"
  proxy_log="$(mktemp "$PROJECT_ROOT/logs/lighthouse-proxy-$(date -u +%Y%m%dT%H%M%S)-XXXXXX")"
  printf '代理操作记录 %s\n' "$proxy_log"
  if sudo caddy validate --config "$2" --adapter caddyfile &&
     sudo caddy reload --config "$2" --adapter caddyfile; then
    printf 'validate and reload: passed\n' > "$proxy_log"
    exit 0
  fi
  printf 'validate or reload: failed\n' > "$proxy_log"
  exit 1
fi
mkdir -p "$PROJECT_ROOT/logs"
precheck="$(mktemp "$PROJECT_ROOT/logs/lighthouse-check-$(date -u +%Y%m%dT%H%M%S)-XXXXXX")"
exec > >(tee "$precheck") 2>&1
printf '预检记录 %s\n' "$precheck"
if [[ "$action" == deploy ]]; then
  command -v flock >/dev/null || fail '缺少依赖：flock'
  [[ -d "$DAMS_INSTALL" ]] || fail '请先运行 prepare。'
  exec 9>"$DAMS_INSTALL/.deployment.lock"
  flock -n 9 || fail '已有部署在执行，请等待同一主机的部署结束。'
fi
check
if [[ "$action" == deploy ]]; then
  systemctl --user daemon-reload
  bash "$PROJECT_ROOT/scripts/deploy-dams.sh" "--confirm-$RELEASE"
  systemctl --user enable dams.service || fail '制品已激活，但服务开机启用失败。请核对用户级 systemd。'
fi

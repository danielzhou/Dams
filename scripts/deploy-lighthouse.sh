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
  start|stop|restart|status|logs|retention) [[ $# -eq 1 ]] || fail "不接受附加参数" ;;
  prune) [[ $# == 2 && "$2" == --apply ]] || fail '先执行 dams retention 预览，再使用 dams prune --apply' ;;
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
  *) fail '用法：deploy-lighthouse.sh prepare | start | restart | stop | status | logs | retention | prune --apply | migrate <SHA> | proxy <Caddyfile> | check <SHA> | deploy <SHA>' ;;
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
  dams_install_cli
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
  local command_name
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
  dams_private_file "$operator_env"
  unset DAMS_PUBLIC_API AGE_RECIPIENT
  dams_load_env "$operator_env" DAMS_PUBLIC_API AGE_RECIPIENT
  [[ "$DAMS_PUBLIC_API" =~ ^https://[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || fail '请检查 DAMS_PUBLIC_API。'
  if [[ -L "$DAMS_INSTALL/current" ]]; then
    [[ "${AGE_RECIPIENT:-}" == age1* ]] || fail '已有后端版本，请填写加密备份公钥。'
  fi
  dams_validate_service
  export DAMS_PUBLIC_API AGE_RECIPIENT GOTOOLCHAIN=local CGO_ENABLED=1
  printf '预检通过。送测提交 %s，改版开关 %s。\n' "$RELEASE" "$DAMS_EXPECT_EDITS"
}

# The SSH receiver installs only the application binary. Upgrade the operator
# files once, from the matching public bundle, without touching private values.
if [[ "$action" == migrate ]]; then
  [[ "$(id -un)" == dams ]] || fail '请以 dams 用户迁移。'
  exec 8>"$config_dir/receive.lock"
  flock -n 8 || fail '接收器正在工作，请稍后再试。'
  dams_lock
  active="$DAMS_INSTALL/current"
  grep -Fxq "RELEASE=$RELEASE" "$active/version.env" || fail '当前程序与迁移包版本不同。'
  dams_validate_service
  dams_check_runtime "$active/dams" "$DAMS_SERVICE_ENV"
  ops="$HOME/.local/share/dams/ops"
  cmp -s "$unit" "$ops/deploy/dams.service" || fail '现有服务单元有自定义改动，请先核对。'
  backup="$(mktemp -d "$ops/previous-XXXXXX")"
  cp -p "$unit" "$config_dir/receive-demo.sh" "$backup/"
  cp -Rp "$ops/scripts" "$backup/"
  echo "原运维文件备份 $backup"
  cd "$PROJECT_ROOT"
  install -m 700 scripts/{deploy-lighthouse,deploy-dams,backup,check-smoke}.sh "$ops/scripts/"
  install -m 600 scripts/lib/{lighthouse-config.sh,retention.py} "$ops/scripts/lib/"
  install -m 600 deploy/dams.service "$ops/deploy/"
  install -m 644 deploy/dams.service "$unit"
  install -m 700 deploy/receive-demo.sh "$config_dir/receive-demo.sh"
  dams_install_cli
  systemctl --user daemon-reload
  echo '已安装。运行 ~/.local/bin/dams status 查看服务。'
  exit 0
fi

active="$DAMS_INSTALL/current"
case "$action" in
  status)
    systemctl --user show dams.service -p ActiveState -p SubState -p MainPID -p UnitFileState
    dams_validate_service
    curl -q -fsS --max-time 3 "http://127.0.0.1:$APP_PORT/healthz"
    dams_ready "$(sed -n 's/^RELEASE=//p' "$active/version.env")" || fail '进程、版本或开关与预期不一致。'
    exit 0 ;;
  logs) exec journalctl --user -u dams.service -n 80 --no-pager -o cat ;;
  retention|prune)
    dams_lock
    exec python3 "$PROJECT_ROOT/scripts/lib/retention.py" "$action" ;;
  stop)
    dams_lock
    exec systemctl --user stop dams.service ;;
  start|restart)
    dams_lock
    cmp -s "$unit" "$PROJECT_ROOT/deploy/dams.service" || fail '请先迁移用户服务单元。'
    dams_validate_service
    dams_check_runtime "$active/dams" "$DAMS_SERVICE_ENV"
    version="$(sed -n 's/^RELEASE=//p' "$active/version.env")"
    systemctl --user daemon-reload
    systemctl --user "$action" dams.service
    dams_wait_ready "$version" || fail '未就绪，请检查 dams logs。'
    echo "Dams ready $version"
    exit 0 ;;
esac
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
  dams_lock
fi
check
if [[ "$action" == deploy ]]; then
  systemctl --user daemon-reload
  bash "$PROJECT_ROOT/scripts/deploy-dams.sh" "--confirm-$RELEASE"
  systemctl --user enable dams.service || fail '制品已激活，但服务开机启用失败。请核对用户级 systemd。'
fi

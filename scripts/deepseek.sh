#!/usr/bin/env bash
# Portable interactive configuration for the Mac checkout and the dams service account.
set -euo pipefail
umask 077
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
if [[ "${1:-}" == copy-server && $# == 1 ]]; then
  # Only copy the public setup helper. The private config never leaves its host.
  command -v pbcopy >/dev/null || { echo "此入口需要 macOS 的 pbcopy。"; exit 1; }
  {
    cat <<'INSTALL'
(
set -eu
umask 077
test "$(id -un)" = dams
cd "$HOME/.config/dams"
cat > deepseek.sh.new <<'DAMS_SETUP_EOF'
INSTALL
    cat "$PROJECT_ROOT/scripts/deepseek.sh"
    printf '%s\n' 'DAMS_SETUP_EOF' 'bash -n deepseek.sh.new' \
      'mv -f deepseek.sh.new deepseek.sh' 'echo "DeepSeek 配置助手已安装"' ')'
  } | pbcopy
  echo "仅配置助手已复制。请以 dams 用户在 Lighthouse 交互终端中粘贴执行。"
  exit 0
fi
if [[ "${1:-}" == local && "${2:-}" == test ]]; then
  [[ $# == 3 && "$3" == --confirm-cost ]] || {
    echo '会使用真实平台额度创建和修改各一次，启动修复可能额外计费。确认后加 --confirm-cost。' >&2
    exit 3
  }
  unset DEEPSEEK_API_KEY DAMS_SECRET DAMS_SSH_KEY DEBUG NODE_DEBUG
  mkdir -p "$PROJECT_ROOT/logs"
  log="$(mktemp "$PROJECT_ROOT/logs/deepseek-test-$(date -u +%Y%m%dT%H%M%S)-XXXXXX")"
  echo "验收记录 $log"
  DAMS_LOCAL_TEST_APPROVED=1 node "$PROJECT_ROOT/src/web/local-live.mjs" 2>&1 | tee "$log"
  exit 0
fi

exec python3 - "$PROJECT_ROOT" "$@" <<'PY'
import argparse
import getpass
import os
from pathlib import Path
import pwd
import re
import secrets
import stat
import sys
import tempfile
import warnings

parser = argparse.ArgumentParser(description="配置平台 DeepSeek，密钥只在终端隐藏输入。")
parser.add_argument("root", help=argparse.SUPPRESS)
parser.add_argument("target", choices=("local", "server"))
parser.add_argument("action", nargs="?", choices=("setup", "start", "status", "disable", "edits-on", "edits-off"), default="setup")
args = parser.parse_args()
root = Path(args.root)
local = args.target == "local"
if local:
    if args.action.startswith("edits-"):
        sys.exit("本地真实联调默认开启改版。")
    if not (root / "scripts/lib/studio.py").is_file():
        sys.exit("请在 Dams 仓库中运行本地配置。")
    path = root / ".env.deepseek"
else:
    if pwd.getpwuid(os.getuid()).pw_name != "dams":
        sys.exit("请用 Lighthouse 的 dams 用户运行服务器配置。")
    path = Path.home() / ".config/dams/deepseek.env"
    if not (path.parent / ".env").is_file():
        sys.exit("服务器基础配置缺失，请先初始化 Lighthouse。")
    if args.action == "start":
        sys.exit("服务器由发布流程加载配置。")
    override = Path.home() / ".config/systemd/user/dams.service.d/90-deepseek.conf"
    unit = "[Service]\nEnvironmentFile=%h/.config/dams/deepseek.env\n"
    if override.is_symlink() or (override.exists() and override.read_text() != unit):
        sys.exit("发现已有自定义服务覆盖配置，请核对 90-deepseek.conf。")

def read_private(file):
    if file.is_symlink():
        sys.exit("拒绝符号链接配置。")
    if not file.exists():
        return {}
    info = file.stat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        sys.exit("需要本人所有的私有文件，请检查权限 600。")
    result = {}
    for line in file.read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        name, sep, value = line.partition("=")
        if name not in allowed or name in result or not sep:
            sys.exit("独立配置格式错误或存在重复字段。")
        result[name] = value
    return result

def save_private(file, contents):
    if file.is_symlink():
        sys.exit("拒绝覆盖符号链接。")
    with tempfile.NamedTemporaryFile(dir=file.parent, prefix=".env.tmp-", mode="w", delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(contents)
            f.flush()
            os.fsync(f.fileno())
            os.replace(tmp, file)
        finally:
            tmp.unlink(missing_ok=True)

allowed = {"DEEPSEEK_API_KEY", "DAMS_VERIFIED_RATES"}
if local:
    allowed.update(("DAMS_SECRET", "DAMS_EDITS_ENABLED"))
cfg = read_private(path)
if args.action == "status":
    print("配置文件", path)
    print("Key 已配置" if cfg.get("DEEPSEEK_API_KEY") else "Key 未配置")
    print("计费开关", "开" if cfg.get("DAMS_VERIFIED_RATES") == "1" else "关")
    if local:
        print("改版开关", "开" if cfg.get("DAMS_EDITS_ENABLED") == "1" else "关")
    sys.exit(0)

if args.action.startswith("edits-"):
    # The SSH receiver compares this flag with the Pages build before switching.
    service = path.parent / ".env"
    if service.is_symlink() or service.stat().st_uid != os.getuid() or service.stat().st_mode & 0o077:
        sys.exit("请检查服务器 .env 的所有者和权限。")
    enabled = "1" if args.action == "edits-on" else "0"
    changed, count = re.subn(r"^DAMS_EDITS_ENABLED=[01]$", "DAMS_EDITS_ENABLED=" + enabled,
                             service.read_text(), flags=re.MULTILINE)
    if count != 1:
        sys.exit("服务器 .env 必须只含一行有效的 DAMS_EDITS_ENABLED。")
    save_private(service, changed)
    print("请在下一次发布前将 GitHub 仓库变量 DAMS_EDITS_ENABLED 也设为", enabled)
    sys.exit(0)

if args.action == "setup":
    # Refuse getpass's echoed fallback on terminals without secure input.
    warnings.simplefilter("error", getpass.GetPassWarning)
    try:
        with open("/dev/tty", "r") as answers, open("/dev/tty", "w") as tty:
            key = getpass.getpass("粘贴 DeepSeek API Key（隐藏输入）: ", stream=tty).strip()
            if not re.fullmatch(r"sk-[A-Za-z0-9_-]{12,}", key):
                sys.exit("Key 格式无效，原配置保留。")
            tty.write("请核对账户费率与预算。启用后真实创建和改版会产生费用。输入 YES 确认: ")
            tty.flush()
            if answers.readline().strip() != "YES":
                sys.exit("已取消，原配置保留。")
    except (getpass.GetPassWarning, OSError, EOFError, KeyboardInterrupt):
        sys.exit("请在交互终端中完成隐藏输入。")
    cfg.update(DEEPSEEK_API_KEY=key, DAMS_VERIFIED_RATES="1")
    if local:
        if not cfg.get("DAMS_SECRET"):
            sys.path.insert(0, str(root / "scripts/lib"))
            from common import local_values
            cfg["DAMS_SECRET"] = local_values().get("DAMS_SECRET") or secrets.token_hex(32)
        cfg["DAMS_EDITS_ENABLED"] = "1"
elif args.action == "disable":
    cfg.update(DEEPSEEK_API_KEY="", DAMS_VERIFIED_RATES="0")

if args.action != "disable":
    if not re.fullmatch(r"sk-[A-Za-z0-9_-]{12,}", cfg.get("DEEPSEEK_API_KEY", "")) or cfg.get("DAMS_VERIFIED_RATES") != "1":
        sys.exit("请先运行 bash scripts/deepseek.sh local setup。")
    if local and (len(cfg.get("DAMS_SECRET", "")) < 32 or cfg.get("DAMS_EDITS_ENABLED") != "1"):
        sys.exit("缺少本地签名密钥或改版开关，请重新配置。")

if args.action != "start":
    save_private(path, "".join(f"{k}={v}\n" for k, v in cfg.items()))
    print("已写入私有配置", path, flush=True)

if local:
    command = ["bash", str(root / "scripts/restart.sh")]
    if args.action == "disable":
        command.append("--fixture")
    else:
        # studio.py only injects these variables into the Go runtime after the builds.
        os.environ.update(cfg)
    os.execvp(command[0], command)

# systemd reads this file last, even after the current release symlink changes.
override.parent.mkdir(parents=True, exist_ok=True)
save_private(override, unit)
print("配置将在下次成功部署时生效。")
PY

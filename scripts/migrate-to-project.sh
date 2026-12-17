#!/usr/bin/env bash
set -euo pipefail
umask 077
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
echo "此工具仅用于 Harness 模板迁移，会复制本仓库的业务配置。Lighthouse 升级请用 setup-demo-deploy.sh --copy-upgrade。" >&2
exec python3 "$PROJECT_ROOT/scripts/lib/migrate.py"  "$@"

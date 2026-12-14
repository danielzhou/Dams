#!/usr/bin/env bash
set -euo pipefail
umask 077
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$PROJECT_ROOT/logs"
log="$(mktemp "$PROJECT_ROOT/logs/install-XXXXXX")"
echo "安装记录 $log"
unset DEEPSEEK_API_KEY BYOK_APPROVED DAMS_SECRET
(
  cd "$PROJECT_ROOT/src"
  go mod download
  go mod verify
  cd "$PROJECT_ROOT/src/web"
  npm ci --ignore-scripts --no-audit --no-fund
) > "$log" 2>&1

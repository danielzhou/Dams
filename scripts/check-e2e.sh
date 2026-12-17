#!/usr/bin/env bash
# P6 only: requires operator-approved external endpoints and explicit test budget.
set -euo pipefail
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_ROOT"
umask 077
unset DEEPSEEK_API_KEY DAMS_SECRET DAMS_SSH_KEY DEBUG NODE_DEBUG
if [[ "${1:-}" == --local ]]; then
  [[ $# == 2 && "$2" == --confirm-cost ]] || { echo '真实数独会计费，需 --confirm-cost'; exit 3; }
  exec node src/web/sudoku-live.mjs --confirm-cost
fi
if [[ "${DAMS_LIVE_E2E:-}" != "approved" || -z "${DAMS_PAGES_URL:-}" ]]; then
  echo '未授权真实模型验收或缺少 Pages 地址'
  exit 3
fi
if [[ ! "${DAMS_EXPECT_EDITS:-}" =~ ^[01]$ ]]; then
  echo '请明确验收目标：DAMS_EXPECT_EDITS=0 为 A，1 为 A+B'
  exit 3
fi
bash "$PROJECT_ROOT/scripts/check-smoke.sh"
if [[ "${DAMS_SCENARIO:-}" == sudoku ]]; then
  exec node src/web/sudoku-live.mjs --online
fi
cd "$PROJECT_ROOT/src/web"
node live.mjs

#!/usr/bin/env bash
set -euo pipefail
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_ROOT/src"
export GOCACHE="$PROJECT_ROOT/logs/go-cache" GOTOOLCHAIN=local
export npm_config_cache="$PROJECT_ROOT/logs/npm-cache"
mkdir -p "$GOCACHE"
# Never pass provider credentials to tests or browser bundlers.
unset DAMS_PROJECT_LIMIT DAMS_DAILY_ROUNDS DEEPSEEK_API_KEY DAMS_SECRET BYOK_APPROVED DAMS_DB DAMS_VERIFIED_RATES
case "${1:?expected check}" in
  lint) test -z "$(gofmt -l ./*.go)" && go vet ./... || exit 1
    cd web; npm run lint ;;
  build) go build -o "$PROJECT_ROOT/logs/dams-build" .
    cd web; npm run build ;;
  test)
    python3 "$PROJECT_ROOT/scripts/lib/test_verify.py"
    report="$(mktemp "$PROJECT_ROOT/logs/go-test-XXXXXX")"
    go test -race -count=1 -coverprofile="$report.cover" -json ./... > "$report" || { grep '"Output"' "$report" | tail -30; exit 1; }
    python3 - "$report" <<'PY'
import json,sys
cases=[j['Test'] for j in map(json.loads,open(sys.argv[1])) if j.get('Test') and j['Action']=='pass']
print('Go tests passed:',len(cases),cases)
if not cases: sys.exit(3)
PY
    go tool cover -func="$report.cover" | tail -1 | awk '{print; if ($NF+0 < 60) exit 1}'
    cd web; npm run test ;;
  integration)
    export VITE_API_ORIGIN=http://127.0.0.1:18080
    DAMS_EVIDENCE="$(mktemp -d "$PROJECT_ROOT/logs/browser-XXXXXX")"
    export DAMS_EVIDENCE
    export DAMS_TEST_BINARY="$PROJECT_ROOT/logs/dams-fixture"
    echo "浏览器证据 $DAMS_EVIDENCE"
    go test -c -o "$DAMS_TEST_BINARY" .
    cd web
    npm run build -- --outDir "$DAMS_EVIDENCE/dist"
    node browser.mjs
    node browser.mjs --board-background
    node browser.mjs --sudoku
    node browser.mjs --projects
    node browser.mjs --versions
    node browser.mjs --edit-failures
    node browser.mjs --replacement
    node browser.mjs --acceptance-journey ;;
  *) exit 3 ;;
esac

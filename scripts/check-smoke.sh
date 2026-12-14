#!/usr/bin/env bash
# Read-only deployment smoke. No user prompt or model call.
set -euo pipefail
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -z "${DAMS_PUBLIC_API:-}" || -z "${STUDIO_ORIGIN:-}" || -z "${RELEASE:-}" ]]; then
  echo '未配置部署目标，跳过线上冒烟'
  exit 3
fi
[[ "$DAMS_PUBLIC_API" =~ ^https://[a-zA-Z0-9.-]+$ && "$STUDIO_ORIGIN" =~ ^https://[a-zA-Z0-9.-]+$ ]]
mkdir -p "$PROJECT_ROOT/logs"
out="$(mktemp -d "$PROJECT_ROOT/logs/smoke-XXXXXX")"
echo "Smoke evidence: $out"
curl -q --fail --silent --show-error --max-time 15 --proto '=https' "$DAMS_PUBLIC_API/healthz" -o "$out/health.json"
python3 - "$out/health.json" "$RELEASE" <<'PY'
import json,sys
h=json.load(open(sys.argv[1]))
if h.get("fixture") is not False or h.get("release")!=sys.argv[2]:sys.exit(1)
PY
curl -q --fail --silent --show-error --max-time 15 --proto '=https' -X OPTIONS "$DAMS_PUBLIC_API/v1/generations" -H "Origin: $STUDIO_ORIGIN" -H "Access-Control-Request-Method: POST" -D "$out/preflight" -o /dev/null
tr -d '\r' < "$out/preflight" | grep -Fxi "Access-Control-Allow-Origin: $STUDIO_ORIGIN"
if [[ -n "${DAMS_PAGES_URL:-}" ]]; then
  [[ "$DAMS_PAGES_URL" == "$STUDIO_ORIGIN/"* ]]
  curl -q --fail --silent --show-error --max-time 15 --proto '=https' "${DAMS_PAGES_URL%/}/release.txt" -o "$out/frontend"
  [[ "$(cat "$out/frontend")" == "$RELEASE" ]]
fi

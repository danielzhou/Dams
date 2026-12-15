#!/usr/bin/env bash
# Read-only deployment smoke. No user prompt or model call.
set -euo pipefail
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -z "${DAMS_PUBLIC_API:-}" || -z "${STUDIO_ORIGIN:-}" || -z "${RELEASE:-}" ]]; then
  echo '未配置部署目标，跳过线上冒烟'
  exit 3
fi
[[ "$DAMS_PUBLIC_API" =~ ^https://[a-zA-Z0-9.-]+$ && "$STUDIO_ORIGIN" =~ ^https://[a-zA-Z0-9.-]+$ ]]
[[ "$RELEASE" =~ ^[a-f0-9]{40}$ && "${DAMS_EXPECT_EDITS:-}" =~ ^[01]?$ ]]
mkdir -p "$PROJECT_ROOT/logs"
out="$(mktemp -d "$PROJECT_ROOT/logs/smoke-XXXXXX")"
echo "Smoke evidence: $out"
curl -q --fail --silent --show-error --max-time 15 --proto '=https' "$DAMS_PUBLIC_API/healthz" -o "$out/health.json"
python3 - "$out/health.json" "$RELEASE" "${DAMS_EXPECT_EDITS:-}" <<'PY'
import json,sys
h=json.load(open(sys.argv[1]))
if h.get("fixture") is not False or h.get("release")!=sys.argv[2]:sys.exit(1)
if sys.argv[3] and h.get("editsEnabled") is not (sys.argv[3]=="1"):sys.exit(1)
PY
for route in generations edits; do
  curl -q --fail --silent --show-error --max-time 15 --proto '=https' -X OPTIONS "$DAMS_PUBLIC_API/v1/$route" \
    -H "Origin: $STUDIO_ORIGIN" -H 'Access-Control-Request-Method: POST' \
    -H 'Access-Control-Request-Headers: authorization,content-type,idempotency-key' -D "$out/$route.preflight" -o /dev/null
  tr -d '\r' < "$out/$route.preflight" | grep -Fxi "Access-Control-Allow-Origin: $STUDIO_ORIGIN"
  python3 - "$out/$route.preflight" <<'PY'
import sys
from pathlib import Path
headers = dict(line.lower().split(":", 1) for line in Path(sys.argv[1]).read_text().splitlines() if ":" in line)
required = {"authorization", "content-type", "idempotency-key"}
if not required.issubset({v.strip() for v in headers.get("access-control-allow-headers", "").split(",")}):
    sys.exit(1)
if "post" not in {v.strip() for v in headers.get("access-control-allow-methods", "").split(",")}:
    sys.exit(1)
PY
done
if [[ -n "${DAMS_PAGES_URL:-}" ]]; then
  [[ "$DAMS_PAGES_URL" == "$STUDIO_ORIGIN/"* ]]
  curl -q --fail --silent --show-error --max-time 15 --proto '=https' "${DAMS_PAGES_URL%/}/release.txt" -o "$out/frontend"
  [[ "$(cat "$out/frontend")" == "$RELEASE" ]]
  if [[ -n "${DAMS_EXPECT_EDITS:-}" ]]; then
    curl -q --fail --silent --show-error --max-time 15 --proto '=https' "${DAMS_PAGES_URL%/}/edits.txt" -o "$out/frontend-edits"
    [[ "$(cat "$out/frontend-edits")" == "$DAMS_EXPECT_EDITS" ]]
  fi
fi

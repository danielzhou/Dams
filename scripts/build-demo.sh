#!/usr/bin/env bash
# SQLite needs CGO. Static linking avoids a newer CI glibc dependency on the host.
set -euo pipefail
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
[[ "$(uname -sm)" == "Linux x86_64" ]] || { echo "Requires Linux amd64"; exit 1; }
mkdir -p "$PROJECT_ROOT/logs"
binary="$PROJECT_ROOT/logs/dams-linux-amd64"
cd "$PROJECT_ROOT/src"
CGO_ENABLED=1 go build -trimpath -tags 'netgo,osusergo,sqlite_omit_load_extension' \
  -ldflags '-s -w -linkmode external -extldflags -static' -o "$binary" .
headers="$(readelf -l "$binary")"
[[ "$headers" != *INTERP* ]] || { echo "Unexpected dynamic loader"; exit 1; }
bash "$PROJECT_ROOT/scripts/check-delivery.sh" "$binary"
digest="$(sha256sum "$binary" | cut -d' ' -f1)"
echo "Linux amd64 SHA256 $digest"
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "digest=$digest" >> "$GITHUB_OUTPUT"
fi

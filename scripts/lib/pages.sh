#!/usr/bin/env bash
# GitHub runners only. Both workflows build the checked-out application revision.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "$RELEASE" =~ ^[0-9a-f]{40}$ && "$(git rev-parse HEAD)" == "$RELEASE" ]]
[[ "$DAMS_PUBLIC_API" =~ ^https://[a-zA-Z0-9.-]+$ && "$DAMS_PAGES_URL" =~ ^https://[a-zA-Z0-9.-]+/ ]]
STUDIO_ORIGIN="$(python3 -c 'import os,urllib.parse; print("https://"+urllib.parse.urlsplit(os.environ["DAMS_PAGES_URL"]).netloc)')"
export STUDIO_ORIGIN
case "$1" in
  build)
    cd src/web
    VITE_API_ORIGIN="$DAMS_PUBLIC_API" npm run build
    printf '%s' "$RELEASE" > dist/release.txt ;;
  check-api)
    unset DAMS_PAGES_URL
    bash scripts/verify.sh --check smoke ;;
  check-live)
    for delay in 0 5 10 20; do
      sleep "$delay"
      if bash scripts/verify.sh --check smoke; then exit 0; fi
    done
    echo "Check API and Pages release.txt before retrying." >&2
    exit 1 ;;
  *) exit 2 ;;
esac

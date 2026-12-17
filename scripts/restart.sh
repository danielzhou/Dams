#!/usr/bin/env bash
set -euo pipefail
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
umask 077
exec python3 "$PROJECT_ROOT/scripts/lib/studio.py" restart "$@"

#!/usr/bin/env bash
set -euo pipefail
exec bash "$(dirname "$0")/notify.sh" "${1:---check}"

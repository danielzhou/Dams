#!/usr/bin/env bash
# Installed separately from the checkout as the forced command of the demo public key.
set -euo pipefail
umask 077
export PATH="$HOME/.local/bin:/usr/local/go/bin:/usr/local/bin:/usr/bin:/bin"
XDG_RUNTIME_DIR="/run/user/$(id -u)"
export XDG_RUNTIME_DIR
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
[[ "$(id -un)" == dams ]]
pattern='^binary (feat/project-versions|dev) ([1-9][0-9]{0,14}) ([0-9a-f]{40}) ([01]) ([0-9a-f]{64})$'
[[ "${SSH_ORIGINAL_COMMAND:-}" =~ $pattern ]] || exit 64
source_branch="${BASH_REMATCH[1]}"
sequence="${BASH_REMATCH[2]}"
release="${BASH_REMATCH[3]}"
edits="${BASH_REMATCH[4]}"
digest="${BASH_REMATCH[5]}"
read -r branch < "$HOME/.config/dams/branch"
[[ "$branch" == "$source_branch" ]] || exit 65

exec 8>"$HOME/.config/dams/receive.lock"
flock -w 30 8
cd "$HOME/.local/share/dams/ops"
current="$HOME/.local/share/dams/releases/current"
if [[ -f "$current/run-number" ]]; then
  read -r previous < "$current/run-number"
  [[ "$previous" =~ ^[0-9]+$ && "$sequence" -ge "$previous" ]] ||
    { echo "Superseded workflow run"; exit 1; }
fi
binary="$(mktemp "$HOME/.local/share/dams/incoming-XXXXXX")"
trap 'rm -f "$binary"' EXIT
head -c 52428801 > "$binary"
[[ -s "$binary" && "$(stat -c %s "$binary")" -le 52428800 ]] || exit 65
printf '%s  %s\n' "$digest" "$binary" | sha256sum -c --status ||
  { echo "Backend checksum mismatch"; exit 1; }
grep -Fxq "DAMS_EDITS_ENABLED=$edits" "$HOME/.config/dams/.env" ||
  { echo "Set the same edits flag on Lighthouse and GitHub."; exit 1; }
export DAMS_BINARY="$binary" DAMS_BINARY_SHA256="$digest" DAMS_RUN_NUMBER="$sequence"
# Keep private host diagnostics off the public workflow log.
mkdir -p logs
record="$(mktemp "logs/ssh-$(date -u +%Y%m%dT%H%M%S)-XXXXXX")"
if bash scripts/deploy-lighthouse.sh deploy "$release" > "$record" 2>&1; then
  printf 'Backend healthy at %s\n' "$release"
else
  printf 'Deployment failed. Check %s and logs/deploy-* on Lighthouse.\n' "$record" >&2
  exit 1
fi

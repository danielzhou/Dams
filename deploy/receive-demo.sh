#!/usr/bin/env bash
# Installed separately from the checkout as the forced command of the demo public key.
set -euo pipefail
umask 077
export PATH="$HOME/.local/bin:/usr/local/go/bin:/usr/local/bin:/usr/bin:/bin"
XDG_RUNTIME_DIR="/run/user/$(id -u)"
export XDG_RUNTIME_DIR
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
export GIT_TERMINAL_PROMPT=0
[[ "$(id -un)" == dams ]]
[[ "${SSH_ORIGINAL_COMMAND:-}" =~ ^deploy\ ([0-9a-f]{40})\ ([01])$ ]] || exit 64
release="${BASH_REMATCH[1]}"
edits="${BASH_REMATCH[2]}"
read -r branch < "$HOME/.config/dams/branch"
[[ "$branch" == feat/project-versions || "$branch" == dev ]] || exit 65

exec 8>"$HOME/.config/dams/receive.lock"
flock -w 30 8
cd "$HOME/dams-deploy"
[[ -z "$(git status --porcelain)" ]]
bundle="$(mktemp "$HOME/.config/dams/incoming-XXXXXX")"
trap 'rm -f "$bundle"' EXIT
head -c 52428801 > "$bundle"
[[ "$(stat -c %s "$bundle")" -le 52428800 ]] || exit 65
latest="$(curl -qfsS --retry 2 --max-time 20 --proto '=https' \
  -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/danielzhou/Dams/commits/$branch")"
[[ "$latest" == "$release" ]] || { echo "Revision is no longer current."; exit 1; }
git bundle verify "$bundle" >/dev/null 2>&1
git -c fetch.fsckObjects=true fetch --quiet --no-tags "$bundle" HEAD
[[ "$(git rev-parse FETCH_HEAD)" == "$release" ]] ||
  { echo "Refusing a superseded or unrelated revision."; exit 1; }
grep -Fxq "DAMS_EDITS_ENABLED=$edits" "$HOME/.config/dams/.env" ||
  { echo "Set the same edits flag on Lighthouse and GitHub."; exit 1; }
git switch --quiet --detach "$release"
# Keep private host diagnostics off the public workflow log.
mkdir -p logs
record="$(mktemp "logs/ssh-$(date -u +%Y%m%dT%H%M%S)-XXXXXX")"
if bash scripts/deploy-lighthouse.sh deploy "$release" > "$record" 2>&1; then
  printf 'Backend healthy at %s\n' "$release"
else
  printf 'Deployment failed. Check %s and logs/deploy-* on Lighthouse.\n' "$record" >&2
  exit 1
fi

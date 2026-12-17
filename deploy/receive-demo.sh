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
git fetch --quiet --no-tags https://github.com/danielzhou/Dams.git "refs/heads/$branch"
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

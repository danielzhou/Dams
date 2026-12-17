#!/usr/bin/env bash
# Called by the isolated GitHub Actions backend job.
set -euo pipefail
umask 077
[[ "${GITHUB_REPOSITORY:-}" == danielzhou/Dams && "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ]]
[[ "${DAMS_PUBLIC_API:-}" =~ ^https://([a-zA-Z0-9.-]+)$ ]]
host="${BASH_REMATCH[1]}"
[[ "${DAMS_SSH_USER:-}" == dams && "${DAMS_EXPECT_EDITS:-}" =~ ^[01]$ ]]
[[ "${DAMS_SSH_HOST_KEY:-}" =~ ^ssh-ed25519[[:blank:]][a-zA-Z0-9+/]+=*$ ]] ||
  { echo "Expected the pinned Ed25519 host public key (two fields)."; exit 1; }
: "${DAMS_SSH_KEY:?Set the dedicated repository secret DAMS_SSH_KEY}"
private_key="$DAMS_SSH_KEY"
unset DAMS_SSH_KEY
tmp="$(mktemp -d "${RUNNER_TEMP:?}/dams-XXXXXX")"
trap 'rm -f "$tmp/key" "$tmp/known_hosts" "$tmp/source.bundle"; rmdir "$tmp"' EXIT
printf '%s\n' "$private_key" | tr -d '\r' > "$tmp/key"
unset private_key
printf '%s %s\n' "$host" "$DAMS_SSH_HOST_KEY" > "$tmp/known_hosts"
ssh-keygen -y -P '' -f "$tmp/key" >/dev/null
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
git bundle create "$tmp/source.bundle" HEAD
ssh -F /dev/null -T -o BatchMode=yes -o IdentitiesOnly=yes -o ForwardAgent=no \
  -o ConnectTimeout=15 -o ServerAliveInterval=30 -o StrictHostKeyChecking=yes \
  -o GlobalKnownHostsFile=/dev/null -o "UserKnownHostsFile=$tmp/known_hosts" \
  -i "$tmp/key" "dams@$host" "deploy $GITHUB_SHA $DAMS_EXPECT_EDITS" < "$tmp/source.bundle"

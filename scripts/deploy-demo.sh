#!/usr/bin/env bash
# Called by the isolated GitHub Actions backend job.
set -euo pipefail
umask 077
[[ "${GITHUB_REPOSITORY:-}" == danielzhou/Dams && "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ]]
[[ "${DAMS_PUBLIC_API:-}" =~ ^https://([a-zA-Z0-9.-]+)$ ]]
host="${BASH_REMATCH[1]}"
[[ "${DAMS_SSH_USER:-}" == dams ]]
[[ "${DAMS_SSH_HOST_KEY:-}" =~ ^ssh-ed25519[[:blank:]][a-zA-Z0-9+/]+=*$ ]] ||
  { echo "Expected the pinned Ed25519 host public key (two fields)."; exit 1; }
: "${DAMS_SSH_KEY:?Set the dedicated repository secret DAMS_SSH_KEY}"
private_key="$DAMS_SSH_KEY"
unset DAMS_SSH_KEY
tmp="$(mktemp -d "${RUNNER_TEMP:?}/dams-XXXXXX")"
trap 'rm -f "$tmp/key" "$tmp/known_hosts"; rmdir "$tmp"' EXIT
printf '%s\n' "$private_key" | tr -d '\r' > "$tmp/key"
unset private_key
printf '%s %s\n' "$host" "$DAMS_SSH_HOST_KEY" > "$tmp/known_hosts"
if ! ssh-keygen -y -P '' -f "$tmp/key" >/dev/null 2>&1; then
  echo "::error::DAMS_SSH_KEY must contain the entire unencrypted multiline OpenSSH private key."
  exit 1
fi
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
binary="$PROJECT_ROOT/logs/dams-linux-amd64"
[[ "${DAMS_BINARY_SHA256:-}" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$DAMS_BINARY_SHA256" "$binary" | sha256sum -c -
[[ "$GITHUB_REF_NAME" == feat/project-versions || "$GITHUB_REF_NAME" == dev ]]
[[ "$GITHUB_RUN_NUMBER" =~ ^[0-9]+$ ]]
# Older receivers require the running server's bit in the wire format.
# A new receiver ignores the slot, including on a cold start.
legacy_edits="$(curl -q -fsS --max-time 8 "$DAMS_PUBLIC_API/healthz" |
  python3 -c 'import json,sys; print(int(json.load(sys.stdin).get("editsEnabled") is True))' 2>/dev/null)" || legacy_edits=0
ssh -F /dev/null -T -o BatchMode=yes -o IdentitiesOnly=yes -o ForwardAgent=no \
  -o ConnectTimeout=15 -o ServerAliveInterval=30 -o StrictHostKeyChecking=yes \
  -o GlobalKnownHostsFile=/dev/null -o "UserKnownHostsFile=$tmp/known_hosts" \
  -i "$tmp/key" "dams@$host" \
  "binary $GITHUB_REF_NAME $GITHUB_RUN_NUMBER $GITHUB_SHA $legacy_edits $DAMS_BINARY_SHA256" < "$binary"

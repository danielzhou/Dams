#!/usr/bin/env bash
# Called by the isolated GitHub Actions backend job.
set -euo pipefail
umask 077
bash "$(dirname "$0")/lib/release-tag.sh"
# This field selects the installed receiver, independent of the Git ref.
case "${DAMS_RECEIVER_CHANNEL:-}" in
  main|feat/project-versions|dev) ;;
  *) echo "Unknown Lighthouse receiver channel"; exit 1 ;;
esac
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
[[ "$GITHUB_RUN_NUMBER" =~ ^[0-9]+$ ]]
# The installed receiver still requires a reserved slot. The service ignores it.
ssh -F /dev/null -T -o BatchMode=yes -o IdentitiesOnly=yes -o ForwardAgent=no \
  -o ConnectTimeout=15 -o ServerAliveInterval=30 -o StrictHostKeyChecking=yes \
  -o GlobalKnownHostsFile=/dev/null -o "UserKnownHostsFile=$tmp/known_hosts" \
  -i "$tmp/key" "dams@$host" \
  "binary $DAMS_RECEIVER_CHANNEL $GITHUB_RUN_NUMBER $GITHUB_SHA 0 $DAMS_BINARY_SHA256" < "$binary"

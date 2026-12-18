#!/usr/bin/env bash
# A release must still identify the checked-out commit at the tip of main.
set -euo pipefail
[[ "${GITHUB_REPOSITORY:-}" == danielzhou/Dams && "${GITHUB_EVENT_NAME:-}" == push ]]
version='^refs/tags/v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
[[ "${GITHUB_REF:-}" =~ $version && "${GITHUB_SHA:-}" =~ ^[a-f0-9]{40}$ ]] ||
  { echo "Expected a stable vMAJOR.MINOR.PATCH tag"; exit 1; }
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
refs="$(git ls-remote --exit-code origin refs/heads/main "$GITHUB_REF" "$GITHUB_REF^{}")"
main="$(awk '$2=="refs/heads/main" {print $1}' <<< "$refs")"
# Annotated tags have a separate object ID. Compare the peeled commit.
target="$(awk -v tag="$GITHUB_REF" '$2==tag {id=$1} $2==tag"^{}" {peeled=$1} END {print peeled ? peeled : id}' <<< "$refs")"
[[ "$main" == "$GITHUB_SHA" && "$target" == "$GITHUB_SHA" ]] ||
  { echo "Release tag, main and checked-out commit must match"; exit 1; }
echo "Verified ${GITHUB_REF#refs/tags/} at $GITHUB_SHA"

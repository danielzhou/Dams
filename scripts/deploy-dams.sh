#!/usr/bin/env bash
# On-host only. The operator provisions a user service and private configuration.
set -euo pipefail
umask 077
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${RELEASE:?full git commit}" "${DAMS_INSTALL:?absolute service directory}" "${DAMS_PUBLIC_API:?}" "${STUDIO_ORIGIN:?}" "${DAMS_SERVICE_ENV:?absolute path to the protected service env}"
[[ "${1:-}" == "--confirm-$RELEASE" && "$(uname -s)" == Linux && "$DAMS_INSTALL" == /* && -d "$DAMS_INSTALL" ]]
[[ "$RELEASE" =~ ^[a-f0-9]{40}$ ]]
if [[ -n "${DAMS_BINARY:-}" ]]; then
  [[ -f "$DAMS_BINARY" && ! -L "$DAMS_BINARY" && -O "$DAMS_BINARY" ]]
  [[ "${DAMS_BINARY_SHA256:-}" =~ ^[0-9a-f]{64}$ && "${DAMS_RUN_NUMBER:-}" =~ ^[0-9]+$ ]]
else
  [[ "$(git -C "$PROJECT_ROOT" rev-parse HEAD)" == "$RELEASE" ]]
  [[ -z "$(git -C "$PROJECT_ROOT" status --porcelain)" ]]
fi
[[ "$DAMS_SERVICE_ENV" == /* && -f "$DAMS_SERVICE_ENV" && ! -L "$DAMS_SERVICE_ENV" && -O "$DAMS_SERVICE_ENV" ]]
[[ "$(stat -c '%a' "$DAMS_SERVICE_ENV")" =~ ^(400|600)$ ]]
[[ "$(realpath "$DAMS_SERVICE_ENV")" != "$PROJECT_ROOT/"* ]]
mkdir -p "$PROJECT_ROOT/logs"
run="$(mktemp -d "$PROJECT_ROOT/logs/deploy-$(date -u +%Y%m%dT%H%M%S)-XXXXXX")"
echo "Deployment evidence: $run"
started="$(date -u '+%Y-%m-%d %H:%M:%S UTC')"
link="$DAMS_INSTALL/current"
[[ ! -e "$link" || -L "$link" ]]
old="$(readlink "$link" || true)"
changed=0
ready() {
  systemctl --user is-active --quiet dams.service &&
    curl -q -fsS --max-time 2 "http://127.0.0.1:${APP_PORT:-8080}/healthz" |
    python3 -c 'import json,sys; h=json.load(sys.stdin); sys.exit(h.get("fixture") is not False or h.get("release") != sys.argv[1])' "$1"
}
wait_ready() {
  for _ in {1..20}; do
    if ready "$1" 2>/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
finish(){
  rc=$?
  trap - EXIT
  set +e
  journalctl --user -u dams.service --since "$started" --no-pager -o cat |
    grep -E '"msg":"(start|invalid_configuration|listen_failed|ledger_unavailable|drain_timeout)"' > "$run/startup.log"
  recovery=none
  if [[ $rc -ne 0 && $changed = 1 ]]; then
    recovery=failed
    if [[ -n "$old" ]]; then
      prev_release="$(sed -n 's/^RELEASE=//p' "$old/version.env")"
      ln -s "$old" "$link.restore.$$" && mv -Tf "$link.restore.$$" "$link" &&
        systemctl --user restart dams.service && wait_ready "$prev_release" && recovery=previous
    else
      if systemctl --user stop dams.service && [[ "$(readlink "$link")" == "$target" ]]; then
        unlink "$link" && recovery=stopped
      fi
    fi
  fi
  printf '{"release":"%s","exit":%d,"recovery":"%s"}\n' "$RELEASE" "$rc" "$recovery" > "$run/result.json"
  exit "$rc"
}
trap finish EXIT
[[ -z "$old" ]] || bash "$PROJECT_ROOT/scripts/backup.sh"
# Version rollback must not bring back a revoked platform key.
target="$(mktemp -d "$DAMS_INSTALL/$RELEASE-XXXXXX")"
if [[ -n "${DAMS_BINARY:-}" ]]; then
  install -m 700 "$DAMS_BINARY" "$target/dams"
  printf '%s  %s\n' "$DAMS_BINARY_SHA256" "$target/dams" | sha256sum -c --status
  printf '%s\n' "$DAMS_RUN_NUMBER" > "$target/run-number"
else
  (cd "$PROJECT_ROOT/src" && go build -trimpath -o "$target/dams" .)
fi
# Keep only the ledger path for migration checks. Credentials stay outside releases.
printf '%s\n' "$DAMS_DB" > "$target/ledger.path"
source "$PROJECT_ROOT/scripts/lib/lighthouse-config.sh"
dams_check_runtime "$target/dams" "$DAMS_SERVICE_ENV"
printf 'RELEASE=%s\n' "$RELEASE" > "$target/version.env"
sha256sum "$target/dams" > "$run/artifact.sha256"
ln -s "$target" "$link.next.$$"
mv -Tf "$link.next.$$" "$link"
changed=1
systemctl --user restart dams.service
wait_ready "$RELEASE"
# The frontend can still point at the previous release while this backend rolls out.
unset DAMS_PAGES_URL
bash "$PROJECT_ROOT/scripts/check-smoke.sh" > "$run/smoke.log" 2>&1

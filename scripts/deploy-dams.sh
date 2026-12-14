#!/usr/bin/env bash
# Manual, on-host only. The host operator provisions a user service and private configuration.
set -euo pipefail
umask 077
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${RELEASE:?full git commit}" "${DAMS_INSTALL:?absolute service directory}" "${DAMS_PUBLIC_API:?}" "${STUDIO_ORIGIN:?}"
[[ "${1:-}" == "--confirm-$RELEASE" && "$(uname -s)" == Linux && "$DAMS_INSTALL" == /* && -d "$DAMS_INSTALL" ]]
[[ "$RELEASE" =~ ^[a-f0-9]{40}$ && "$(git -C "$PROJECT_ROOT" rev-parse HEAD)" == "$RELEASE" ]]
[[ -z "$(git -C "$PROJECT_ROOT" status --porcelain)" ]]
mkdir -p "$PROJECT_ROOT/logs"
run="$(mktemp -d "$PROJECT_ROOT/logs/deploy-$(date -u +%Y%m%dT%H%M%S)-XXXXXX")"
echo "Deployment evidence: $run"
link="$DAMS_INSTALL/current"
[[ ! -e "$link" || -L "$link" ]]
old="$(readlink "$link" || true)"
target="$DAMS_INSTALL/$RELEASE"
changed=0
finish(){
  rc=$?
  trap - EXIT
  set +e
  journalctl --user -u dams.service -n 30 --no-pager -o cat | grep -E '"msg":"(start|listen_failed|ledger_unavailable)"' > "$run/startup.log"
  recovery=none
  if [[ $rc -ne 0 && $changed = 1 ]]; then
    recovery=failed
    if [[ -n "$old" ]]; then
      ln -s "$old" "$link.restore.$$" && mv -Tf "$link.restore.$$" "$link" && systemctl --user restart dams.service && systemctl --user is-active --quiet dams.service && recovery=previous
    else
      systemctl --user stop dams.service && recovery=stopped
    fi
  fi
  printf '{"release":"%s","exit":%d,"recovery":"%s"}\n' "$RELEASE" "$rc" "$recovery" > "$run/result.json"
  exit "$rc"
}
trap finish EXIT
if [[ "$old" != "$target" ]]; then
  [[ -z "$old" ]] || bash "$PROJECT_ROOT/scripts/backup.sh"
  mkdir -p "$target"
  (cd "$PROJECT_ROOT/src" && go build -trimpath -o "$target/dams" .)
  printf 'RELEASE=%s\n' "$RELEASE" > "$target/version.env"
  sha256sum "$target/dams" > "$run/artifact.sha256"
  ln -s "$target" "$link.next.$$"
  mv -Tf "$link.next.$$" "$link"
  changed=1
  systemctl --user restart dams.service
fi
for n in {1..20}; do
  if systemctl --user is-active --quiet dams.service && curl -q -fsS --max-time 2 http://127.0.0.1:8080/healthz | grep -Fq "$RELEASE"; then
    bash "$PROJECT_ROOT/scripts/check-smoke.sh" > "$run/smoke.log" 2>&1
    exit 0
  fi
  sleep 1
done
exit 1

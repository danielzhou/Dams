#!/usr/bin/env bash
# Run on the host manually. Pipe the SQLite backup directly to an encrypted archive.
set -euo pipefail
umask 077
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${DAMS_DB:?choose the ledger}" "${DAMS_BACKUP_DIR:?choose a private backup directory}" "${AGE_RECIPIENT:?set a public age recipient}"
[[ "$DAMS_DB" = /* && -f "$DAMS_DB" && "$DAMS_BACKUP_DIR" = /* && -d "$DAMS_BACKUP_DIR" ]]
command -v age >/dev/null
mkdir -p "$PROJECT_ROOT/logs"
EVIDENCE="$(mktemp -d "$PROJECT_ROOT/logs/backup-XXXXXX")"
export EVIDENCE
python3 - <<'PY'
import os, sqlite3, subprocess, json, time
from pathlib import Path
root=Path(os.environ["DAMS_BACKUP_DIR"])
target=root/("dams-%d.sqlite.age" % time.time_ns())
src=sqlite3.connect(Path(os.environ["DAMS_DB"]).as_uri()+"?mode=ro",uri=True)
snapshot=sqlite3.connect(":memory:")
src.backup(snapshot)
if snapshot.execute("pragma quick_check").fetchone()[0]!="ok":
    raise RuntimeError("snapshot integrity check failed")
blob=snapshot.serialize()
with target.open("xb") as output:
    subprocess.run(["age","-r",os.environ["AGE_RECIPIENT"]],input=blob,stdout=output,check=True)
Path(os.environ["EVIDENCE"],"result.json").write_text(json.dumps({"archive":target.name,"bytes":target.stat().st_size}))
print("Encrypted snapshot",target.name)
PY

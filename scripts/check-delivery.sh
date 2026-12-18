#!/usr/bin/env bash
# Check a local release binary, with no SSH, cloud credentials or model traffic.
set -euo pipefail
umask 077
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
mkdir -p "$PROJECT_ROOT/logs"
log="$(mktemp "$PROJECT_ROOT/logs/delivery-$(date -u +%Y%m%dT%H%M%S)-XXXXXX")"
echo "Evidence: $log"
cd "$PROJECT_ROOT"
for script in scripts/lib/release-tag.sh scripts/{deploy-demo,deploy-dams,deploy-lighthouse,build-demo}.sh deploy/receive-demo.sh; do
  bash -n "$script"
done
if [[ $# == 0 ]]; then
  bash scripts/verify.sh --check build
  binary=logs/dams-build
else
  binary="$1"
fi
python3 - "$binary" <<'PY' | tee "$log"
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import socket
import sqlite3
from string import Template
import subprocess
import sys
import tempfile
import time
import urllib.request

binary = Path(sys.argv[1]).resolve(strict=True)
release = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
digest = hashlib.sha256(binary.read_bytes()).hexdigest()
# Check the actual SSH command shape against the receiver without executing shell input.
sender = Path("scripts/deploy-demo.sh").read_text()
receiver = Path("deploy/receive-demo.sh").read_text()
command = Template(re.search(r'"(binary [^"]+)"', sender).group(1))
pattern = re.search(r"^pattern='([^']+)'", receiver, re.M).group(1)
for branch in ("main", "dev", "feat/project-versions"):
    message = command.substitute(DAMS_RECEIVER_CHANNEL=branch, GITHUB_RUN_NUMBER="123",
                                 GITHUB_SHA=release, DAMS_BINARY_SHA256=digest)
    match = re.fullmatch(pattern, message)
    if not match or match.groups() != (branch, "123", release, "0", digest):
        sys.exit("SSH command and receiver mismatch")
if re.fullmatch(pattern, f"deploy {release} 1") or re.fullmatch(pattern, message[:-1]):
    sys.exit("Receiver accepted a legacy or malformed request")
print("PASS: binary transport contract and legacy command rejection")

# Exercise the tag gate against a disposable repository, never a live remote.
gate = Path("scripts/lib/release-tag.sh").resolve()
with tempfile.TemporaryDirectory(prefix="dams-tag-") as temp:
    def git(*args):
        return subprocess.check_output(["git", "-c", "user.name=Dams CI", "-c",
            "user.email=ci@example.invalid", *args], cwd=temp, text=True).strip()
    git("init", "-q", "-b", "main")
    git("remote", "add", "origin", ".")
    git("commit", "-q", "--allow-empty", "-m", "test")
    git("tag", "-a", "v1.0.0", "-m", "test")
    git("tag", "v1.0.1")
    def verify(ref, expected):
        env = dict(os.environ, GITHUB_REPOSITORY="danielzhou/Dams", GITHUB_EVENT_NAME="push",
                   GITHUB_REF=ref, GITHUB_SHA=git("rev-parse", "HEAD"))
        result = subprocess.run(["bash", str(gate)], cwd=temp, env=env, capture_output=True)
        if (result.returncode == 0) != expected:
            sys.exit(f"Unexpected tag gate result: {ref}")
    for tag in ("v1.0.0", "v1.0.1"):
        verify("refs/tags/" + tag, True)
    for tag in ("v01.0.0", "v1.0.0-rc1", "v1.0.0.extra"):
        git("tag", tag)
        verify("refs/tags/" + tag, False)
    verify("refs/heads/main", False)
    verify("refs/tags/v9.9.9", False)
    git("switch", "-q", "-c", "other")
    git("commit", "-q", "--allow-empty", "-m", "not on main")
    git("tag", "v2.0.0")
    verify("refs/tags/v2.0.0", False)
    git("switch", "-q", "main")
    git("commit", "-q", "--allow-empty", "-m", "new main")
    verify("refs/tags/v1.0.0", False)
print("PASS: annotated and lightweight releases, malformed, missing, stale and off-main tags")

origin = "https://studio.example.invalid"
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
def request(endpoint, credential=None):
    headers = {"Origin": origin, "Content-Type": "application/json"}
    if credential:
        headers["Authorization"] = "Bearer " + credential
    body = b"{}" if endpoint.startswith("/v1/") else None
    with opener.open(urllib.request.Request(url + endpoint, data=body, headers=headers), timeout=2) as reply:
        return json.load(reply)

with tempfile.TemporaryDirectory(prefix="dams-delivery-") as temp:
    root = Path(temp)
    current = root / "current"
    current.mkdir()
    (current / "dams").symlink_to(binary)
    (current / "version.env").write_text(f"RELEASE={release}\n")
    secret = secrets.token_hex(32)
    credential = None
    for enabled in ("0", "1"):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        url = f"http://127.0.0.1:{port}"
        (root / ".env").write_text(
            f"STUDIO_ORIGIN={origin}\nAPP_PORT={port}\nDAMS_DB={root}/test.sqlite\n"
            f"DAMS_SECRET={secret}\nDAMS_EDITS_ENABLED={enabled}\nDAMS_VERIFIED_RATES=0\n")
        env = {"PATH": os.environ["PATH"]}
        for filename in (root / ".env", current / "version.env"):
            env.update(line.split("=", 1) for line in filename.read_text().splitlines())
        if enabled=="1":
            env.update(DAMS_PROJECT_LIMIT="2", DAMS_DAILY_ROUNDS="7")
        invalid = dict(env, DAMS_VERIFIED_RATES="1", DEEPSEEK_API_KEY="")
        rejected = subprocess.run([current / "dams","--check-config"], env=invalid, cwd=root,
                                  timeout=5, capture_output=True, text=True)
        diagnostic = rejected.stdout + rejected.stderr
        if rejected.returncode != 1 or "DEEPSEEK_API_KEY" not in diagnostic or secret in diagnostic:
            sys.exit("Missing key must fail before opening the ledger, with a safe field name")
        # A losing process may neither report success nor recover another owner's work.
        if enabled == "1":
            with sqlite3.connect(env["DAMS_DB"]) as db:
                db.execute("INSERT INTO requests(subject,id,state,expires) VALUES('fixture','busy','running',?)",
                           (int(time.time())+180,))
            db.close()
            with socket.socket() as busy:
                busy.bind(("127.0.0.1", port))
                busy.listen()
                conflict = subprocess.run([binary], env=env, cwd=root, capture_output=True, timeout=5)
                if conflict.returncode == 0 or b"listen_failed" not in conflict.stdout or b'"msg":"start"' in conflict.stdout:
                    sys.exit("Port collision was not reported correctly")
            with sqlite3.connect(env["DAMS_DB"]) as db:
                if db.execute("SELECT state FROM requests WHERE id='busy'").fetchone() != ("running",):
                    sys.exit("Failed start mutated ledger")
            db.close()
        process = subprocess.Popen([current / "dams"], env=env, cwd=root, stdout=subprocess.DEVNULL)
        try:
            for attempt in range(80):
                if process.poll() is not None:
                    sys.exit("Go service exited before readiness")
                try:
                    health = request("/healthz")
                    break
                except OSError:
                    time.sleep(0.1)
            else:
                sys.exit("Go service readiness timed out")
            if health != {"fixture": False, "release": release, "editsEnabled": enabled == "1"}:
                sys.exit("Unexpected version, fixture or edit flag")
            with socket.socket() as spare:
                spare.bind(("127.0.0.1",0))
                alternate = str(spare.getsockname()[1])
            duplicate = subprocess.run([binary],env=dict(env,APP_PORT=alternate),cwd=root,capture_output=True,timeout=5)
            if not duplicate.returncode or b"ledger_lock_failed" not in duplicate.stdout:
                sys.exit("Duplicate ledger owner not rejected")
            if not credential:
                credential = request("/v1/identities")["credential"]
            session = request("/v1/sessions", credential)
            expected=(2,7) if enabled=="1" else (3,10)
            quota=session["quota"]
            if (quota["available"],quota["roundLimit"]) != expected or quota["platformAvailable"]:
                sys.exit("Unexpected quota or paid model availability")
            headers = {"Origin": origin, "Authorization": "Bearer " + session["token"]}
            with opener.open(urllib.request.Request(url+"/v1/providers", headers=headers),timeout=2) as reply:
                if json.load(reply)["editsAvailable"] is not (enabled == "1"):
                    sys.exit("Unexpected runtime edit capability")
            print(f"PASS: release={release} fixture=false edits={enabled} session and SQLite OK")
        finally:
            if process.poll() is None:
                process.terminate()
                if process.wait(timeout=10) != 0:
                    sys.exit("SIGTERM did not stop cleanly")
PY

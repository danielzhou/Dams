"""Local launch only. Isolate fixture executables and never source shell input."""
import argparse
import json
import os
import signal
import subprocess
import sys
import time
import urllib.request
from common import ROOT, local_values, evidence_dir

run_dir = ROOT / "logs" / "run"
state = run_dir / "studio.json"
src = ROOT / "src"


def owns(data):
    result = subprocess.run(["ps", "-p", str(data["pid"]), "-o", "command="],
                            capture_output=True, text=True)
    executable = str(run_dir / ("fixture" if data["fixture"] else "dams"))
    return result.returncode == 0 and result.stdout.strip().split(" -test.")[0] == executable


def stop():
    if not state.exists():
        print("本地服务未启动")
        return
    data = json.loads(state.read_text())
    if owns(data):
        os.kill(data["pid"], signal.SIGTERM)
        for _ in range(510):
            if not owns(data):
                break
            time.sleep(0.2)
        else:
            raise RuntimeError("服务仍在退出，未终止其他进程")
    state.unlink()
    print("本地服务已停止")


def start(fixture):
    if state.exists() and owns(json.loads(state.read_text())):
        raise RuntimeError("已有服务运行，请使用 restart.sh")
    run_dir.mkdir(parents=True, exist_ok=True)
    directory = evidence_dir("start")
    print("启动记录", directory, flush=True)
    cfg = local_values()
    env = {k: v for k, v in os.environ.items() if k in
           ("PATH", "HOME", "TMPDIR", "LANG", "USER", "GOPATH", "GOMODCACHE", "GOPROXY")}
    env.update(GOCACHE=str(ROOT / "logs/go-cache"), GOTOOLCHAIN="local",
               VITE_API_ORIGIN="http://127.0.0.1:8080")
    binary = run_dir / ("fixture" if fixture else "dams")
    cmd = ["go", "test", "-c"] if fixture else ["go", "build"]
    with (directory / "build.log").open("wb") as output:
        for args, cwd in [(cmd + ["-o", str(binary), "."], src),
                          (["npm", "run", "build"], src / "web")]:
            subprocess.run(args, cwd=cwd, env=env, stdout=output, stderr=subprocess.STDOUT, check=True)
    args = [str(binary)]
    if fixture:
        env["DAMS_FIXTURE"] = "local-only"
        args += ["-test.run=^TestLocalStudio$", "-test.v", "-test.timeout=0"]
    else:
        for key in ("DAMS_SECRET", "DEEPSEEK_API_KEY", "DAMS_VERIFIED_RATES", "DAMS_EDITS_ENABLED"):
            env[key] = cfg.get(key, "")
        env.update(STUDIO_ORIGIN="http://127.0.0.1:4173", APP_PORT="8080",
                   DAMS_DB=str(run_dir / "local.sqlite"),RELEASE="local")
        if len(env["DAMS_SECRET"]) < 32:
            raise RuntimeError("先在本地环境配置 DAMS_SECRET，或显式使用 --fixture")
    with (directory / "startup.log").open("wb") as output:
        proc = subprocess.Popen(args, cwd=src, env=env, start_new_session=True,
                                stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(80):
        if proc.poll() is not None:
            break
        try:
            with opener.open("http://127.0.0.1:8080/healthz", timeout=.5) as res:
                ok = json.load(res)["fixture"] == fixture
            with opener.open("http://127.0.0.1:4173/",timeout=.5) as res:
                ok = ok and res.status == 200
            if ok and proc.poll() is None:
                state.write_text(json.dumps({"pid":proc.pid,"fixture":fixture}))
                print("http://127.0.0.1:4173/", "本地模拟" if fixture else "本地工作区")
                return
        except (OSError, ValueError, KeyError):
            pass
        time.sleep(.1)
    if proc.poll() is None:
        proc.terminate()
    raise RuntimeError("启动失败，请检查端口与启动记录")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["start","stop"])
    parser.add_argument("--fixture", action="store_true")
    args = parser.parse_args()
    try:
        start(args.fixture) if args.action == "start" else stop()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))

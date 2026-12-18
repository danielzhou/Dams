"""Local launch only. Isolate fixture executables and never source shell input."""
import argparse
import json
import os
from pathlib import Path
import shutil
import signal
import stat
import re
import subprocess
import sys
import time
import urllib.request
from common import ROOT, evidence_dir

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


def app_config():
    # Never source a shell file or pass its contents to npm or the compiler.
    path = ROOT / ".env"
    if not path.exists():
        raise RuntimeError("缺少 .env，请从 .env.example 创建私有配置，或显式使用 --fixture")
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) not in (0o400, 0o600):
        raise RuntimeError(".env 须为本人所有的普通文件，执行 chmod 600 .env 并检查属主")
    keys = {"DAMS_SECRET", "DEEPSEEK_API_KEY", "DAMS_VERIFIED_RATES", "DAMS_EDITS_ENABLED",
            "KEY_ORIGIN", "BYOK_APPROVED", "QWEN_WORKSPACE", "DAMS_PROJECT_LIMIT", "DAMS_DAILY_ROUNDS"}
    cfg = {}
    for number, line in enumerate(path.read_text().splitlines(), 1):
        if not line or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        if not sep or key not in keys or key in cfg or not re.fullmatch(r"[A-Za-z0-9_./:@,+%=-]*", value):
            raise RuntimeError(f".env 第 {number} 行字段未知、重复或格式错误，请核对 .env.example")
        cfg[key] = value
    return cfg


def start(fixture, restart):
    if not restart and state.exists() and owns(json.loads(state.read_text())):
        raise RuntimeError("已有服务运行，请使用 restart.sh")
    run_dir.mkdir(parents=True, exist_ok=True)
    directory = evidence_dir("start")
    print("启动记录", directory, flush=True)
    if (Path.home() / ".local/share/dams/ops/scripts/deploy-lighthouse.sh").is_file():
        raise RuntimeError("此脚本仅供本机开发。请用 dams restart 或 bash ~/.local/share/dams/ops/scripts/deploy-lighthouse.sh restart")
    for tool in ("go", "npm", "node"):
        if not shutil.which(tool):
            raise RuntimeError(f"本地开发需要 {tool}。Lighthouse 请使用 dams restart 或 bash ~/.local/share/dams/ops/scripts/deploy-lighthouse.sh restart")
    cfg = {} if fixture else app_config()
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
        env.update(cfg)
        env.update(STUDIO_ORIGIN="http://127.0.0.1:4173", APP_PORT="8080",
                   DAMS_DB=str(run_dir / "local.sqlite"),RELEASE="local")
        subprocess.run([*args, "--check-config"], cwd=src, env=env, check=True)
    if restart:
        stop()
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
    parser = argparse.ArgumentParser(description="仅用于本机开发。Lighthouse 服务使用 dams start / restart / stop。")
    parser.add_argument("action", choices=["start","stop","restart"])
    parser.add_argument("--fixture", action="store_true")
    args = parser.parse_args()
    try:
        stop() if args.action == "stop" else start(args.fixture, args.action == "restart")
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))

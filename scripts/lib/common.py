"""Shared configuration and evidence helpers; no third-party dependencies."""
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
from datetime import datetime, timezone
import uuid

ROOT = Path(__file__).resolve().parents[2]
CHECKS = ('preflight', 'build', 'lint', 'test', 'integration', 'e2e', 'smoke', 'benchmark')


def inside(relative):
    path = (ROOT / relative).resolve()
    if path != ROOT and ROOT not in path.parents:
        raise ValueError('路径必须位于项目内')
    return path


def parse_jsonc(text):
    """Strip // and /* */ comments outside string literals, then parse JSON."""
    out, in_str, esc = [], False, False
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if in_str:
            out.append(c)
            if esc:
                esc = False
            elif c == '\\':
                esc = True
            elif c == '"':
                in_str = False
            i += 1
            continue
        if c == '"':
            in_str = True
            out.append(c)
            i += 1
            continue
        if c == '/' and i + 1 < n and text[i + 1] == '/':
            while i < n and text[i] not in '\r\n':
                i += 1
            continue
        if c == '/' and i + 1 < n and text[i + 1] == '*':
            i += 2
            while i + 1 < n and not (text[i] == '*' and text[i + 1] == '/'):
                i += 1
            i += 2
            continue
        out.append(c)
        i += 1
    return json.loads(''.join(out))


def configuration():
    data = parse_jsonc((ROOT / 'harness.json').read_text())
    if data.get('version') != 1:
        raise ValueError('harness.json version 必须是 1')
    project = data['project']
    if project['mode'] not in ('new', 'existing'):
        raise ValueError('project.mode 必须是 new 或 existing')
    inside(project['code_dir'])
    for name, item in data['checks'].items():
        if name not in CHECKS:
            raise ValueError('未知检查项：' + name)
        command = item['command']
        if command is not None and command != 'auto' and not (
            isinstance(command, list) and command and all(isinstance(x, str) and x for x in command)
        ):
            raise ValueError(name + '.command 应为参数数组、auto 或 null')
        cwd = item.get('cwd', '@code')
        inside(project['code_dir'] if cwd == '@code' else cwd)
        timeout = item.get('timeout_seconds', 300)
        if type(timeout) is not int or not 1 <= timeout <= 3600:
            raise ValueError(name + '.timeout_seconds 应在 1..3600')
    key = data.get('notification', {}).get('webhook_env', 'FEISHU_WEBHOOK_URL')
    if not re.fullmatch(r'[A-Z_][A-Z0-9_]*', key):
        raise ValueError('notification.webhook_env 格式错误')
    return data


def local_values():
    values = {}
    # Plain KEY=value only. Never execute a dotenv file as shell code.
    for name in ('.env', '.env.local'):
        file = ROOT / name
        if file.is_file():
            for line in file.read_text().splitlines():
                key, sep, value = line.partition('=')
                key = key.strip()
                if sep and re.fullmatch(r'[A-Z_][A-Z0-9_]*', key):
                    values[key] = value.strip().strip('\"\'')
    return {**values, **os.environ}


def redact(text):
    for key, value in local_values().items():
        if re.search(r'KEY|TOKEN|PASSWORD|SECRET|WEBHOOK|CREDENTIAL', key, re.I) and len(value) >= 4:
            text = text.replace(value, '[REDACTED]')
    text = re.sub(r'https://open\.feishu\.cn/open-apis/bot/v2/hook/[^\s\"\']+', '[WEBHOOK]', text)
    return re.sub(r'(?i)(authorization\s*[:=]\s*)([^\r\n]+)', r'\1[REDACTED]', text)


def run(command, cwd=ROOT, timeout=300, env=None, stdin=None):
    proc = subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
    try:
        output, _ = proc.communicate(stdin.encode() if stdin is not None else None, timeout=timeout)
        return proc.returncode, redact(output.decode(errors='replace'))
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid, signal.SIGKILL)
        output, _ = proc.communicate()
        return 124, redact(output.decode(errors='replace')) + '\nTIMEOUT\n'


def evidence_dir(prefix):
    directory = ROOT / 'logs' / (prefix + '-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S') + '-' + uuid.uuid4().hex[:8])
    directory.mkdir(parents=True, mode=0o700)
    return directory


def revision():
    try:
        code, commit = run(['git', 'rev-parse', 'HEAD'], timeout=5)
        _, status = run(['git', 'status', '--porcelain'], timeout=5)
        _, diff = run(['git', 'diff', 'HEAD'], timeout=5)
        return {'commit': commit.strip() if code == 0 else None, 'dirty': bool(status.strip()),
                'tracked_diff_sha256': hashlib.sha256(diff.encode()).hexdigest()}
    except OSError:
        return {'commit': None, 'dirty': None}

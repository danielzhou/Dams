"""Deterministic checks. 0=all selected checks pass; 1=failed; 3=not executed."""
import argparse
import json
from pathlib import Path
import re
import shutil
import sys
import time
from common import CHECKS, ROOT, configuration, evidence_dir, inside, redact, revision, run

DOCS = ['requirement', 'solution', 'gate-review', 'development', 'code-review', 'testing', 'release']
DEFAULTS = {'P1': [], 'P2': ['test'], 'P3': [], 'P4': ['lint', 'test'],
            'P5': ['lint', 'test'], 'P6': ['test', 'integration', 'smoke', 'e2e'], 'P7': []}


def structure(config):
    required = ['AGENTS.md', 'README.md', 'harness.json', '.gitignore', '.env.example',
                'security/constraints.md', 'standards/structure.md', 'standards/coding.md',
                'memory/RECORD_RULE.md', 'docs/product/brief.md']
    required += ['agents/' + role + '.md' for role in ('requirement-analyst', 'solution-architect', 'implementation-gate-reviewer', 'developer', 'code-reviewer', 'qa-tester', 'orchestrator-pm')]
    required += ['docs/features/_template/' + name + '.md' for name in DOCS]
    missing = [p for p in required if not (ROOT / p).is_file()]
    for p in ('agents', 'docs/features/_template', 'scripts', config['project']['code_dir']):
        if not inside(p).is_dir():
            missing.append(p + '/')
    # Secrets/log evidence must be ignored even in repositories with existing .gitignore.
    for p in ('.env', '.env.local', 'logs/harness-probe.log'):
        code, _ = run(['git', 'check-ignore', '--no-index', '-q', p]) if shutil.which('git') else (1, '')
        if code and (ROOT / '.git').exists():
            missing.append('Git ignore: ' + p)
    if shutil.which('git'):
        code, tracked = run(['git', 'ls-files', '--', '.env', '.env.local'])
        if code == 0 and tracked.strip():
            missing.append('敏感环境文件已经被 Git 跟踪')
    return (1, '\n'.join(missing)) if missing else (0, '框架结构与配置检查通过')


def auto_command(name, cwd):
    if (cwd / 'go.mod').is_file():
        return {'lint': ['go', 'vet', './...'], 'test': ['go', 'test', '-json', './...'],
                'build': ['go', 'build', './...']}.get(name)
    if (cwd / 'package.json').is_file():
        scripts = json.loads((cwd / 'package.json').read_text()).get('scripts', {})
        return ['npm', 'run', name] if name in scripts else None
    if any((cwd / p).exists() for p in ('pyproject.toml', 'requirements.txt', 'pytest.ini')):
        return {'test': ['python3', '-m', 'pytest'], 'lint': ['python3', '-m', 'ruff', 'check', '.']}.get(name)
    if (cwd / 'pom.xml').is_file():
        return {'test': ['mvn', '-B', '-DfailIfNoTests=true', 'test'], 'build': ['mvn', '-B', '-DskipTests', 'package']}.get(name)
    return None


def check(name, config):
    item = config['checks'].get(name, {})
    command = item.get('command')
    cwd = inside(config['project']['code_dir'] if item.get('cwd', '@code') == '@code' else item['cwd'])
    if not cwd.is_dir():
        return 1, '检查目录不存在', None
    if command == 'auto':
        command = auto_command(name, cwd)
    if not command:
        return 3, '未配置或无法识别检查入口；不能视为通过', None
    if not shutil.which(command[0]):
        return 3, '缺少工具：' + command[0], command
    if command[:2] in (['bash', 'scripts/test.sh'], ['bash', 'scripts/lint.sh']):
        return 1, '检查入口不能递归调用 Harness 包装脚本，请指向项目实际检查脚本', command
    code, output = run(command, cwd, item.get('timeout_seconds', 300))
    if code == 0 and command[:3] == ['go', 'test', '-json']:
        events = []
        for line in output.splitlines():
            try:
                events.append(json.loads(line))
            except json.JSONDecodeError:
                pass
        if not any(e.get('Action') == 'pass' and e.get('Test') for e in events):
            code, output = 3, output + '\n没有实际通过的 Go 测试用例，不能视为测试通过\n'
    return code, output, command


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stage', choices=DEFAULTS)
    parser.add_argument('--feature')
    parser.add_argument('--flow', choices=['full', 'lite'], default='full')
    parser.add_argument('--check', action='append', choices=['structure', *CHECKS])
    args = parser.parse_args()
    if args.stage and not args.feature:
        parser.error('--stage 需要 --feature')
    if args.feature and not re.fullmatch(r'[a-z][a-z0-9]*(?:-[a-z0-9]+)*', args.feature):
        parser.error('feature 使用小写英文、数字及连字符')
    if args.flow == 'lite' and args.stage not in (None, 'P4', 'P5', 'P6'):
        parser.error('轻量流程仅 P4/P5/P6；适用性须由人工确认')
    if os_depth():
        raise ValueError('检测到验证脚本递归调用')
    config = configuration()
    directory = evidence_dir('verify')
    results = []
    names = args.check or ['preflight', 'lint', 'test']
    if args.stage:
        # Explicit checks extend the gate. Never let a partial run impersonate a stage.
        names = list(dict.fromkeys(['preflight', *DEFAULTS[args.stage], *(args.check or [])]))
        if 'e2e' in names:
            names.append(names.pop(names.index('e2e')))
    if args.stage:
        selected = DOCS[:int(args.stage[1:])] if args.flow == 'full' else DOCS[3:int(args.stage[1:])]
        missing = [n + '.md' for n in selected if not (ROOT / 'docs/features' / args.feature / (n + '.md')).is_file()]
        results.append({'check': 'documents', 'status': 'failed' if missing else 'passed',
                        'exit_code': 1 if missing else 0, 'detail': missing})
    for name in names:
        start = time.monotonic()
        if name == 'e2e' and any(r['exit_code'] != 0 for r in results):
            code, output, command = 3, '前置验证未通过，跳过可能付费的端到端测试', None
        elif name in ('structure', 'preflight'):
            code, output = structure(config)
            command = None
            if name == 'preflight' and code == 0 and config['checks'].get('preflight', {}).get('command') is not None:
                code, extra, command = check('preflight', config)
                output += '\n' + extra
        else:
            try:
                code, output, command = check(name, config)
            except (OSError, ValueError) as error:
                code, output, command = 1, redact(str(error)), None
        status = 'passed' if code == 0 else 'not_run' if code == 3 else 'failed'
        (directory / (name + '.log')).write_text(redact(output))
        results.append({'check': name, 'status': status, 'exit_code': code, 'command': command,
                        'seconds': round(time.monotonic() - start, 2), 'log': name + '.log'})
        print(f'{name}: {status} (exit={code})')
    code = 1 if any(r['status'] == 'failed' for r in results) else 3 if any(r['status'] == 'not_run' for r in results) else 0
    summary = {'stage': args.stage, 'feature': args.feature, 'flow': args.flow, **revision(),
               'exit_code': code, 'checks': results,
               'boundary': '仅检查执行证据；不代表人工确认、语义评审或阶段准入。未选择的验收项仍需人工核对。'}
    (directory / 'run.json').write_text(redact(json.dumps(summary, ensure_ascii=False, indent=2)) + '\n')
    print('证据：' + str(directory / 'run.json'))
    print(summary['boundary'])
    return code


def os_depth():
    import os
    depth = int(os.getenv('HARNESS_VERIFY_DEPTH', '0'))
    os.environ['HARNESS_VERIFY_DEPTH'] = str(depth + 1)
    return depth > 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, TypeError) as error:
        print('验证配置错误：' + redact(str(error)), file=sys.stderr)
        sys.exit(1)

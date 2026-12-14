"""In-place, per-file migration. Conflicts abort before any target mutation."""
import argparse
import json
import re
from pathlib import Path
import sys
from common import ROOT, parse_jsonc


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target', type=Path)
    parser.add_argument('--mode', choices=['new', 'existing'], default='new')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--force', action='store_true', help='保留旧参数：跳过确认，但绝不覆盖冲突')
    args = parser.parse_args()
    target = args.target.expanduser().resolve()
    if target == ROOT or ROOT in target.parents or target in ROOT.parents:
        raise ValueError('目标不能是模板自身、祖先或子目录')
    if args.mode == 'existing' and not target.is_dir():
        raise ValueError('existing 目标目录必须存在')
    if args.mode == 'new' and target.exists():
        allowed = {'.git', '.gitignore', 'README.md', 'LICENSE', '.DS_Store'}
        if any(p.name not in allowed for p in target.iterdir()):
            raise ValueError('new 模式要求空业务目录；已有代码请使用 --mode existing')
    files = {}
    for name in ('AGENTS.md', 'CLAUDE.md', '.env.example', '.claude/settings.json', 'memory/RECORD_RULE.md'):
        files[name] = (ROOT / name).read_bytes()
    for name in ('agents', 'security', 'standards', 'scripts', '.claude/hooks', 'docs/_templates', 'docs/features/_template'):
        for p in (ROOT / name).rglob('*'):
            if p.is_file() and '__pycache__' not in p.parts and p.suffix != '.pyc':
                files[str(p.relative_to(ROOT))] = p.read_bytes()
    # Seed project-level documents only if absent; never import template feature history.
    for name in ('docs/product/brief.md', 'docs/product/requirement.md', 'docs/product/changelog.md',
                 'docs/design/architecture.md', 'docs/plans/debt/debt.md'):
        if not (target / name).exists():
            files[name] = (ROOT / name).read_bytes()
    if not (target / 'README.md').exists():
        files['README.md'] = (ROOT / 'docs/_templates/project-readme-template.md').read_bytes()
    if not (target / 'harness.json').exists():
        template_text = (ROOT / 'harness.json').read_text()
        project = {'mode': args.mode, 'code_dir': '.' if args.mode == 'existing' else 'src'}
        new_text = re.sub(r'("project"\s*:\s*)\{[^}]*\}',
                          lambda m: m.group(1) + json.dumps(project, ensure_ascii=False),
                          template_text, count=1)
        parse_jsonc(new_text)  # 自检
        files['harness.json'] = new_text.encode()
    conflicts, pending = [], []
    for name, content in sorted(files.items()):
        dest = target / name
        if dest.resolve() != dest or any(p.is_symlink() for p in [dest, *dest.parents] if p != target.parent):
            conflicts.append(name + ' (symbolic link)')
        elif dest.exists():
            if not dest.is_file() or dest.read_bytes() != content:
                conflicts.append(name)
        else:
            pending.append(name)
    for name in ('.gitignore', 'logs'):
        dest = target / name
        if dest.is_symlink() or (dest.exists() and (dest.is_dir() if name == '.gitignore' else not dest.is_dir())):
            conflicts.append(name)
    print('接入计划：' + args.mode + '；保留原业务目录与 README')
    for name in pending:
        print('ADD ' + name)
    for name in conflicts:
        print('CONFLICT ' + name)
    if conflicts:
        print('未写入目标。请比较并人工合并上述文件后重试；不会自动覆盖。')
        return 2
    if args.dry_run:
        print('预览完成，未写入目标')
        return 0
    if not args.force and input('确认添加以上文件并补充 Git 忽略规则？[y/N] ').lower() not in ('y', 'yes'):
        return 0
    target.mkdir(parents=True, exist_ok=True)
    for name in pending:
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(files[name])
        if dest.suffix == '.sh':
            dest.chmod(0o755)
    ignore = target / '.gitignore'
    text = ignore.read_text() if ignore.exists() else ''
    additions = ['/.env', '/.env.local', '/logs/', '**/__pycache__/', '*.pyc', '/.claude/settings.local.json']
    # Append at the end to override an earlier negation without rewriting existing rules.
    block = '\n# Harness local files\n' + '\n'.join(additions) + '\n'
    if not text.endswith(block):
        ignore.write_text(text + block)
    if args.mode == 'new':
        (target / 'src').mkdir(exist_ok=True)
        if not (target / 'src/README.md').exists():
            (target / 'src/README.md').write_text('# 业务代码\n\n在此初始化业务代码及语言模块。\n')
    log = target / 'logs'
    log.mkdir(exist_ok=True, mode=0o700)
    (log / 'harness-migration.json').write_text(json.dumps({'mode': args.mode, 'added': pending, 'conflicts': []}, indent=2))
    print('接入完成；请配置验证入口，然后执行 bash scripts/check-structure.sh。未初始化业务代码或伪报测试通过。')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, EOFError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)

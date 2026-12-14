"""Shell entrypoint for local configuration; never configures models."""
import argparse
import getpass
import json
import os
import re
import sys
import shutil
import subprocess
from common import ROOT, configuration, inside


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', choices=['new', 'existing'])
    parser.add_argument('--code-dir')
    parser.add_argument('--notification', action='store_true')
    args = parser.parse_args()
    data = configuration()
    if args.mode:
        data['project']['mode'] = args.mode
    if args.code_dir:
        if not inside(args.code_dir).is_dir():
            raise ValueError('代码目录必须存在且在项目内')
        data['project']['code_dir'] = args.code_dir
    if args.mode or args.code_dir:
        (ROOT / 'harness.json').write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    if args.notification:
        if not sys.stdin.isatty():
            raise ValueError('请在交互终端输入 Webhook，不通过命令参数传递密钥')
        if shutil.which('git') and subprocess.run(['git', 'ls-files', '--error-unmatch', '.env.local'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            raise ValueError('.env.local 已被 Git 跟踪，请先移出版本控制再填写密钥')
        if (ROOT / '.gitignore').is_symlink():
            raise ValueError('拒绝修改符号链接 .gitignore')
        url = getpass.getpass('飞书 Webhook（隐藏输入，留空取消）：').strip()
        if not url:
            return
        if not re.fullmatch(r'https://open\.feishu\.cn/open-apis/bot/v2/hook/[a-zA-Z0-9-]+', url):
            raise ValueError('Webhook 格式错误')
        key = data['notification']['webhook_env']
        target = ROOT / '.env.local'
        if target.is_symlink():
            raise ValueError('拒绝写入符号链接环境文件')
        lines = target.read_text().splitlines() if target.exists() else []
        lines = [line for line in lines if line.partition('=')[0].strip() != key]
        lines.append(key + '=' + url)
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w') as out:
            out.write('\n'.join(lines) + '\n')
        target.chmod(0o600)
        ignore = ROOT / '.gitignore'
        with ignore.open('a') as out:
            out.write('\n# Harness local credentials\n/.env.local\n')
        text = (ROOT / 'harness.json').read_text()
        new_text = re.sub(r'("channel"\s*:\s*)"[^"]*"', r'\g<1>"feishu"', text, count=1)
        if new_text == text:
            raise ValueError('harness.json 缺少 notification.channel 字段')
        (ROOT / 'harness.json').write_text(new_text)
        print('已启用 feishu 渠道并保存 .env.local（0600），未发送消息')
    print('配置就绪；验证入口仍需按项目实际情况填写 harness.json。')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)

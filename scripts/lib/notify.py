"""Shared notification dispatch. Channel is configured in harness.json, never hardcoded."""
import argparse
import json
import re
import shutil
import subprocess
import sys
from datetime import datetime
from common import ROOT, configuration, local_values


def channel():
    data = configuration().get('notification', {})
    return data.get('channel', 'none'), data.get('webhook_env', 'FEISHU_WEBHOOK_URL')


def channel_blocked_reason():
    name, _ = channel()
    if name == 'none':
        return '通知未启用（harness.json notification.channel=none）'
    if name != 'feishu':
        return '通知渠道未实现：' + name
    return None


def webhook():
    name, key = channel()
    if name != 'feishu':
        return ''
    url = local_values().get(key, '').strip()
    if url and not re.fullmatch(r'https://open\.feishu\.cn/open-apis/bot/v2/hook/[a-zA-Z0-9-]+', url):
        raise ValueError('飞书 Webhook 格式错误')
    return url


def send(url, body):
    payload = {'msg_type': 'text', 'content': {'text': 'Harness · ' + body[:1800] + '\n' + datetime.now().isoformat(timespec='seconds')}}
    response = subprocess.run(['curl', '--disable', '--silent', '--max-time', '8', '--fail',
                               '--header', 'Content-Type: application/json', '--data-binary', '@-', url],
                              input=json.dumps(payload).encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              timeout=10)
    if response.returncode:
        raise ValueError(f'通知请求失败（curl exit={response.returncode}）')
    try:
        result = json.loads(response.stdout)
    except (ValueError, UnicodeError):
        raise ValueError('飞书返回无效 JSON') from None
    code = result.get('code') if isinstance(result, dict) else None
    if type(code) is not int or code != 0:
        raise ValueError('飞书未确认接收（code 非 0 或缺失）')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--event', choices=['waiting-confirmation', 'permission', 'check-failed', 'checkpoint'])
    parser.add_argument('--feature', default='project')
    parser.add_argument('--message')
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--check', action='store_true')
    group.add_argument('--send', action='store_true', help='真实发送一条联通测试')
    args = parser.parse_args()
    if not args.check and not args.send and (not args.event or not args.message):
        parser.error('需要 --event 和 --message，或 --check / --send')
    if not shutil.which('curl'):
        raise ValueError('缺少 curl')
    blocked = channel_blocked_reason()
    if args.check:
        if blocked:
            print(blocked)
            return 3
        if not webhook():
            print('feishu 渠道已启用，但 Webhook 未配置；运行 bash scripts/setup.sh --notification')
            return 3
        print('通知配置与 curl 检查通过（离线，渠道由 harness.json 决定）')
        return 0
    url = webhook()
    if not url:
        print(blocked or 'Webhook 未配置，请运行 bash scripts/setup.sh --notification')
        return 3
    from common import redact
    body = '飞书通知联通测试' if args.send else f'{args.event} · {args.feature}\n{redact(args.message)}'
    send(url, body)
    print('飞书已接受通知（code=0）')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired):
        print('通知失败：请检查配置、网络或飞书响应；不会替代阶段确认', file=sys.stderr)
        sys.exit(1)

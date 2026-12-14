"""Claude Code 飞书通知；hook 尽力投递，诊断命令严格报告失败。"""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from datetime import datetime

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/lib"))
STAGES = {
    "gate-review.md": "P3 闸门评估",
    "code-review.md": "P5 代码评审",
    "testing.md": "P6 测试验证",
}


from notify import webhook, send


def message(kind, event):
    data = event.get("tool_input", {})
    if kind == "ask":
        lines = []
        for i, q in enumerate(data.get("questions", []), 1):
            lines.append(f"{i}. {q.get('question', '')}")
            labels = [o.get("label", "") for o in q.get("options", [])[:4]]
            if labels:
                lines.append("   选项：" + " / ".join(labels))
        return "AI 需要您确认，请回到终端回答\n" + "\n".join(lines)[:600]
    if kind == "permission":
        titles = {"permission_prompt": "AI 需要您在终端确认权限", "idle_prompt": "AI 正在等待您的指令"}
        title = titles.get(event.get("notification_type"))
        if title:
            return title + "\n" + (event.get("message") or event.get("title") or "")[:300]
    if kind == "checkpoint":
        parts = Path(data.get("file_path", "")).parts
        if len(parts) < 4 or parts[-4:-2] != ("docs", "features") or parts[-1] not in STAGES:
            return None
        stage = STAGES[parts[-1]]
        content = data.get("content", "")
        if re.search(r"NO-GO|阻塞|不通过|FAIL", content, re.I):
            verdict = "需要复核（检测到阻塞关键词）"
        elif re.search(r"\bGO\b|通过|PASS", content, re.I):
            verdict = "检测到通过关键词，请核对文档"
        else:
            verdict = "待查看完整文档"
        preview = (content or data.get("new_string", ""))[:200]
        return f"{stage} · {parts[-2]}\n{verdict}\n{'/'.join(parts[-4:])}\n{preview}\n请回到终端确认。"


def check_hooks():
    settings = json.loads((ROOT / ".claude/settings.json").read_text(encoding="utf-8"))
    for event, matcher, script in [
        ("PreToolUse", "AskUserQuestion", "ask"), ("Notification", "", "permission"),
        ("PostToolUse", "Write", "checkpoint"), ("PostToolUse", "Edit", "checkpoint"),
    ]:
        path = f".claude/hooks/{script}-notifier.sh"
        groups = settings.get("hooks", {}).get(event, [])
        if not (ROOT / path).is_file() or not any(
            group.get("matcher", "") == matcher and any(
                path in hook.get("command", "") for hook in group.get("hooks", [])
            ) for group in groups
        ):
            raise ValueError(f"缺少模板 hook 注册或脚本：{event} {matcher} {path}")
    if not shutil.which("curl"):
        raise ValueError("缺少 curl")


def main(mode):
    url = webhook()
    if mode in ("--check", "--send"):
        check_hooks()
        if not url:
            raise ValueError("通知渠道未启用（harness.json notification.channel）或 FEISHU_WEBHOOK_URL 未配置")
        if mode == "--send":
            send(url, "飞书通知联通测试")
            print("飞书已接受测试消息（code=0）")
        else:
            print("飞书配置、依赖和模板 hook 注册检查通过（离线）")
    elif url:
        body = message(mode, json.load(sys.stdin))
        if body:
            send(url, body)


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except (OSError, ValueError) as error:
        print(f"Harness 飞书通知：{error}", file=sys.stderr)
        sys.exit(1)

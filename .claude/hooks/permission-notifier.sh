#!/usr/bin/env bash
# 通知失败仍允许 Claude 继续处理当前事件。
python3 "$(dirname "$0")/feishu_notifier.py" permission || true

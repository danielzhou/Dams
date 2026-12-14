#!/usr/bin/env bash
set -euo pipefail
cat <<'EOF'
部署入口说明（本命令不连接服务器，也不执行任何部署）：
框架只定义通用约束，具体部署由项目自建 scripts/deploy*.sh 实现：
  - 测试环境部署位于 P6 内、发布结论之前，是否必选由 solution.md 决定并人工确认；
  - 部署必须人工确认后手动执行，禁止 Agent 裸写 ssh/scp/systemctl；
  - 部署脚本至少校验制品/版本、启动就绪、业务冒烟、启动日志，并具备失败恢复；
  - 生产发布按 release.md 的人工步骤执行，禁止自动上线；
  - 验证结果记录在 testing.md，禁止把测试部署或诊断成功等同于生产发布成功。
EOF



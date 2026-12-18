# Dams · 应用开发入口

Go 服务负责创建和改版请求、调用模型、校验产物、管理额度。[工作区](web/README.md)负责运行、保存和恢复作品。[个人授权页](keypage/README.md)采用独立来源，公开 Demo 未开放该渠道。

## 如何运行

在仓库根目录执行[安装与启动](../README.md#安装与启动)。先用固定数独验证工作区，需要真实模型时按[本机配置](../docs/plans/ab-deployment.md#mac)切换。脚本会传递明确允许的运行参数，构建前端时不传入模型密钥。

| 环境 | 页面 / API / 授权页 | 状态与隔离 |
|---|---|---|
| 本地模拟 | 4173 / 8080 / 8081 | Go 测试二进制，临时 SQLite，模拟 Key 只用随机 UUID |
| 本地真实 | 4173 / 8080 / 可选 8081 | 根目录 `.env`，账本在 `logs/run/local.sqlite`。与手工模拟共用浏览器来源，试不同项目时分开浏览器配置 |
| Chrome 集成 | 14173 / 18080 / 18081 | 专用夹具、临时账本和临时构建目录，可与本机服务同时运行 |
| 公共 Demo | Pages / 主机环回 18087 经 HTTPS 反代 / 未开放 | Linux amd64 二进制由 systemd 托管，持久账本在主机。按[运维手册](../docs/plans/ab-deployment.md)操作 |

## 项目配额

应用配置支持 `DAMS_PROJECT_LIMIT=3` 与 `DAMS_DAILY_ROUNDS=10`，分别允许 1–100 和 1–10000 的整数。旧文件缺项时采用默认值。首页展示本地项目占用，工作区展示当前项目剩余轮数。首次成功预览及后续成功挂载的候选各占一轮，自动修复不另扣个人轮数。平台总调用上限、预算和分钟限流继续独立生效。

`GET /v1/quota` 的 limit、used、reserved、available 描述当天项目名额，roundLimit 为每项目每日上限，projects 按项目 ID 返回已用、预占及剩余轮数。旧单项目无法还原历史项目 ID 的当日用量暂记在空键，由旧存储位认领。新部署在写入非默认配置前需同步主机脚本的字段白名单。实际验收版本见[联合发布记录](../docs/features/project-versions/release.md)。

## 从现象定位代码

| 现象 | 先查 | 关键判断 |
|---|---|---|
| 重启报错 | [本机启动器](../scripts/lib/studio.py)、[main.go](main.go) | 区分缺构建依赖、配置错误、账本锁冲突、监听失败。全部监听成功后才打开账本 |
| 服务返回 502 | [model.go](model.go)、[模型响应测试](model_response_test.go) | 在 `logs/start-*/startup.log` 以 `model_rejected` 和请求 ID 查固定原因。完整扁平响应归一化后仍校验字段、内容、大小和摘要 |
| 创建与改版处理不同 | [server.go](server.go)、[edits.go](edits.go) | 创建提交描述。改版还需源码授权、当前版本号、修订号和摘要。请求 ID 用于去重 |
| 额度和费用不同步 | [ledger.go](ledger.go) | `requests` 记录个人预占与结算，`attempts` 记录每次平台支出，修复另计尝试。未知成本按上限预留 |
| 候选未保存 | [工作区版本流程](web/README.md#版本与并发) | 后端成功回执只证明挂载，采用还需浏览器事务提交并重开 |
| 未看到个人渠道 | [keys.go](keys.go)、[独立授权页](keypage/README.md) | 核对授权来源与渠道名单，不能用平台凭据替代个人授权 |

## 测试入口

`bash scripts/test.sh` 包含 Go 竞态检测、Web 单测和脚本测试。`bash scripts/verify.sh --check integration` 使用真实浏览器和模拟模型，`bash scripts/check-delivery.sh` 检查正式二进制、端口与账本。两类测试都不需要模型费用。真实数独需另行授权，详见[复验顺序](../docs/plans/roadmap.md#3-本地验收计划)。

[架构](../docs/design/architecture.md) · [A 创建接口](../docs/features/generate-preview/solution.md#6-接口设计) · [B 修改接口](../docs/features/project-versions/solution.md#6-接口设计)

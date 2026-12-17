# Dams — 用自然语言创建网站和网页工具

[打开在线 Demo](https://danielzhou.github.io/Dams/) · [路线图](docs/plans/roadmap.md) · [本次验收](docs/features/project-versions/release.md)

输入「给我写个简单的数独吧，最简单的demo我看下。」试着填一个空格。接着说「只把页面标题改为晚间数独，保留题面和交互」。确认发送当前版源码，试用候选，选择采用或放弃。刷新后可继续打开已采用版，也可以恢复上一版。

## 项目简介

- 首页提供自由输入和四个示例。真实模型适配器支持返回作品、追问用途或说明当前能力限制。
- 工作区提供隔离预览、桌面和窄屏切换、只读源码。同一浏览器站点只保留一个项目，清除站点数据可能导致作品丢失。
- 匿名浏览器每天 3 次，北京时间零点重置。首次预览或候选挂载成功扣一次，放弃候选不退款，采用与恢复不额外调用模型。首次预览遇到可定位的启动脚本异常时，平台可在预算内自动修复一次。个人密钥渠道默认关闭。

## 🛠️ 技术栈

| 层面 | 技术 | 版本 |
|---|---|---|
| 服务端 | Go 标准库 HTTP、CGO | Go 1.26 |
| 工作区 | React、TypeScript、Vite | 19、5、7 |
| 数据 | SQLite、go-sqlite3、IndexedDB、Web Crypto | SQLite 3，驱动 1.14 |
| 检查 | Go race、Vitest、Playwright | Vitest 4、Playwright 1 |

## 🏗️ 架构概览

~~~text
浏览器工作区 ───► Go API ───► 平台模型 / 已获准的个人模型
  ├─ 隔离预览       └── SQLite 记录匿名身份、额度和尝试
  └─ 本地加密快照
独立授权页 ────► Go 单次授权接口
~~~

当前版与上一已采用版的代码和对话保存在同一浏览器来源下。临时候选刷新后丢弃。作品运行时输入的任务或筛选条件不承诺持久化。详见[架构说明](docs/design/architecture.md)。

## 📁 项目结构

~~~text
Dams/
├── src/
│   ├── web/             React 工作区与浏览器测试
│   ├── keypage/         独立授权页
│   └── *.go             HTTP、模型、额度及测试
├── scripts/             本地启停、测试与交付脚本
├── deploy/              服务单元、受限接收器与配置模板
├── .github/workflows/   Demo 自动发布与手动补发 Pages
├── docs/                产品、架构和各阶段证据摘要
├── agents/              研发角色约定
├── memory/              项目决策记录
├── security/            安全约束
└── standards/           工程规范
~~~

## 🚀 快速开始

### 前置条件

本地开发适用于 macOS 或 Linux。准备 Go 1.26、支持 CGO 的 C 编译器、Node.js 24 或 26、npm、Python 3.11+ 和 Bash。浏览器集成测试另需 Chrome 或 Chromium。全部命令从仓库根目录执行。

### 安装与启动

~~~bash
bash scripts/install-app.sh
bash scripts/start.sh --fixture
~~~

打开 [本地工作区](http://127.0.0.1:4173/)，确认右上角显示“本地模拟”。无需注册或输入真实密钥。

1. 输入上面的数独提示。模拟模式使用固定 4×4 棋盘，首行第二格可以填 2。
2. 修改标题，采用候选后刷新，选择「继续上次项目」并打开「上一版」恢复。
3. 输入 `broken` 可检查一次启动修复。模拟模式不使用真实模型，其他描述可能得到固定样例。

### 常用命令

| 用途 | 命令 |
|---|---|
| 本地真实模式启动或重启 | `bash scripts/start.sh` 或 `bash scripts/restart.sh` |
| 停止本地服务 | `bash scripts/stop.sh` |
| 重启本地模拟 | `bash scripts/restart.sh --fixture` |
| 结构检查 | `bash scripts/check-structure.sh` |
| 联合静态检查 | `bash scripts/lint.sh` |
| Go、前端和脚本测试 | `bash scripts/test.sh` |
| 正式构建 | `bash scripts/verify.sh --check build` |
| 独立本地 Chrome 集成 | `bash scripts/verify.sh --check integration` |
| 正式制品启动、端口冲突与账本检查 | `bash scripts/check-delivery.sh` |
| 本地真实数独验收，会计费 | `bash scripts/check-e2e.sh --local --confirm-cost` |

## ⚙️ 配置说明

本地真实模式只从仓库根目录的私有 `.env` 读取应用配置，权限 600 或 400。按照 [本机设置](docs/plans/ab-deployment.md#mac) 从 [.env.example](.env.example) 创建。旧的 `.env.deepseek`、`.env.local` 和同名进程变量不覆盖应用字段。Lighthouse 的应用配置在 `~/.config/dams/.env`，使用 [服务器模板](deploy/lighthouse.env.example)。密钥只留在对应环境。

| 变量 | 作用 | 默认值或要求 |
|---|---|---|
| DAMS_SECRET | 匿名票据及摘要 | 正式服务必填，至少 32 字节，保持稳定 |
| DEEPSEEK_API_KEY、DAMS_VERIFIED_RATES | 平台调用及费率确认 | 开关必填 0 或 1。启用必须填 Key 并核准费用，模板默认关闭 |
| DAMS_EDITS_ENABLED | 改版、采用与恢复 | 必填 0 或 1，模板默认 0。浏览器跟随后端，关写时可读两版 |
| STUDIO_ORIGIN、APP_PORT、DAMS_DB | 被允许的工作区来源、端口、账本路径 | 本机启动器固定环回来源、8080 和本地状态路径；部署时显式设置来源及独立持久目录 |
| KEY_ORIGIN、BYOK_APPROVED、QWEN_WORKSPACE | 独立授权域及供应商名单 | 默认关闭，真实代转须先获准 |
| VITE_API_ORIGIN | 公开 API 地址 | 本地使用环回地址。Pages 构建取自仓库变量 DAMS_PUBLIC_API |
| CHROME_BIN | 浏览器测试可执行文件 | 可选，macOS 优先使用已安装的 Chrome |

正式本地进程使用 `bash scripts/start.sh`。真实模型可能产生费用，不会自动回退到样例。不要向描述框、仓库、日志或反馈记录粘贴密钥。

## 🚢 部署

[GitHub Pages](https://danielzhou.github.io/Dams/) 托管前端，腾讯云 Lighthouse 的 systemd 用户服务运行 Go。推送应用改动到配置的发布分支后，[Actions](.github/workflows/deploy-demo.yml) 先测试，再通过 SSH 上传 Linux 二进制，核对后端 SHA 后发布前端并执行联合冒烟。仅修改根 README、docs 或 memory 不触发应用发布。[线上版本](https://danielzhou.github.io/Dams/release.txt) 对应应用提交。

**服务器无需 npm。** 本地启停脚本会重新构建前端。主机日常使用 `dams status`、`dams logs`、`dams restart`。已有主机需先[更新运维包](docs/plans/ab-deployment.md#lighthouse-旧主机仅迁移一次)，只改密钥与开关无需重新发布 Pages。

## 📚 文档导航

- [产品入口](docs/product/brief.md) · [需求总览](docs/product/requirement.md) · [需求变更](docs/product/changelog.md)
- [首次创建方案](docs/features/generate-preview/solution.md) · [评审](docs/features/generate-preview/code-review.md) · [测试](docs/features/generate-preview/testing.md)
- [修改与恢复](docs/features/project-versions/solution.md) · [数独实测](docs/features/project-versions/testing.md) · [部署手册](docs/plans/ab-deployment.md)
- [独立密钥页](src/keypage/README.md) · [浏览器工作区](src/web/README.md)

## 🎮 功能特性

| 范围 | 状态 |
|---|---|
| A 从空白创建并重开 | 本地与公网数独创建、填数、重开通过 |
| B 对话修改与版本恢复 | 公网数独改标题、采用、刷新、恢复通过 |
| C 保存例子与复验 | 暂缓，待真实反馈后重评 |

## 📞 支持与联系

使用 [GitHub Issues](https://github.com/danielzhou/Dams/issues) 提交已脱敏的复现步骤、浏览器版本和错误类别。
